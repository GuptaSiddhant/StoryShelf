/** Capturing a build a second time, on a real SQLite file: a retry, and a job redelivered after a kill. */
import type { CaptureRunner } from "@storyshelf/core/adapter/capture-runner";
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { createCaptureHandler } from "@storyshelf/core/capture";
import { createDatabaseCaptureQueue } from "@storyshelf/core/jobs";
import { createShelfLogger } from "@storyshelf/core/logger";
import {
  BaselineModel,
  BuildModel,
  CaptureAttemptModel,
  CommentModel,
  InsightModel,
  ProjectModel,
  SnapshotModel,
} from "@storyshelf/core/models";
import { storybookZipPath } from "@storyshelf/core/paths";
import type { Snapshot } from "@storyshelf/core/schema";
import { fakeImageEngine, makeStorage } from "@storyshelf/core/test-helpers";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import AdmZip from "adm-zip";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const logger = createShelfLogger({ level: "silent" });
const STORIES = ["a", "b", "c", "d", "e"].map((name) => `button--${name}`);

let dir = "";
const opened: DatabaseAdapter[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "storyshelf-recapture-"));
});
afterEach(async () => {
  await Promise.allSettled(opened.splice(0).map(async (db) => await db.lifecycle?.teardown()));
  rmSync(dir, { recursive: true, force: true });
});

/** A connection to the test's database file, as another worker process would open it. */
async function connect(): Promise<DatabaseAdapter> {
  const db = createSqliteDatabase(join(dir, "shelf.sqlite"));
  opened.push(db);
  await db.lifecycle?.setup({ config: {}, logger });
  return db;
}

function storybookZip(): Buffer {
  const entries = Object.fromEntries(
    STORIES.map((id) => [
      id,
      { id, name: id, title: "Button", importPath: "./B.stories.tsx", type: "story" },
    ]),
  );
  const zip = new AdmZip();
  zip.addFile("index.json", Buffer.from(JSON.stringify({ v: 5, entries })));
  return zip.toBuffer();
}

/** What the fake renderer does: the image and axe findings per story, and how a pass goes wrong. */
interface Renders {
  imageOf: (storyId: string) => string;
  failing: Set<string>;
  a11y: string[];
  /** Awaited once at the start of each pass. */
  before?: (() => Promise<void>) | undefined;
}

function fakeRunner(renders: Renders): CaptureRunner {
  return {
    metadata: { name: "Fake", version: "0", kind: "fake", category: "capture-runner" },
    images: fakeImageEngine(),
    cancel: async () => {},
    render: async (input) => {
      await renders.before?.();
      const failures: { storyId: string; viewportName: string; error: string }[] = [];
      for (const story of input.stories) {
        if (renders.failing.has(story.id)) {
          failures.push({ storyId: story.id, viewportName: "desktop", error: "render failed" });
          continue;
        }
        // oxlint-disable-next-line no-await-in-loop -- one capture at a time
        await input.onCapture?.({
          story,
          viewportName: "desktop",
          viewport: { name: "desktop", width: 1280, height: 720 },
          screenshot: Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            Buffer.alloc(16), // the size, read as 0 x 0 by the fake image engine
            Buffer.from(renders.imageOf(story.id)),
          ]),
          a11y: renders.a11y,
        });
      }
      return { captures: [], failures };
    },
  };
}

/** `db` of a worker that dies while storing: its insert number `after + 1` into snapshots never returns. */
function dyingWhileStoring(db: DatabaseAdapter, after: number, died: () => void): DatabaseAdapter {
  let stored = 0;
  const insert: DatabaseAdapter["insert"] = async (table, values) => {
    if (table === db.tables.snapshots) {
      stored += 1;
      if (stored > after) {
        died();
        return await new Promise<never>(() => {});
      }
    }
    return await db.insert(table, values);
  };
  return new Proxy(db, {
    get: (target, key) => {
      if (key === "insert") return insert;
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? (value.bind(target) as unknown) : value;
    },
  });
}

/** `db` of a worker that stalls before it first reads the build's snapshots, until `resume` settles. */
function stallingBeforeTheClear(db: DatabaseAdapter, resume: () => Promise<void>): DatabaseAdapter {
  let stalled: Promise<void> | undefined;
  return new Proxy(db, {
    get: (target, key) => {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      if (key !== "list") return value.bind(target) as unknown;
      return async (...args: unknown[]): Promise<unknown> => {
        if (args[0] === db.tables.snapshots) {
          stalled ??= resume();
          await stalled;
        }
        return await (value.apply(target, args) as Promise<unknown>);
      };
    },
  });
}

async function world(mode: { sharded: boolean }) {
  const db = await connect();
  const { storage, objects } = makeStorage();
  const project = await new ProjectModel(db).create({ name: "P", requireVerifiedDefault: false });
  const builds = new BuildModel(db);
  const renders: Renders = { imageOf: (id) => id, failing: new Set(), a11y: [] };
  const newBuild = async (branch: string) => {
    const created = await builds.create(project.id, {
      gitSha: `sha-${branch}`,
      gitBranch: branch,
      isDefault: branch === "main",
    });
    await storage.write(storybookZipPath(project.id, created.id), storybookZip());
    return created;
  };
  const shards: string[] = [];
  const handler = (on: DatabaseAdapter) =>
    createCaptureHandler({
      db: on,
      storage,
      runner: fakeRunner(renders),
      scratchDir: join(dir, "scratch"),
      logger,
      maxRetries: 2,
      shardSize: mode.sharded ? 2 : undefined,
      enqueue: async (job) => {
        shards.push(job.shard);
        await Promise.resolve();
      },
    });
  const run = async (
    id: string,
    on: DatabaseAdapter = db,
    shard?: string,
    attempts = 2,
    receipt?: string,
  ) => {
    const generation = (await builds.get(id))?.captureGeneration ?? 0;
    await handler(on).run(
      { buildId: id, shard, attempts, receipt, data: { generation } },
      { logger, touch: () => {}, signal: new AbortController().signal },
    );
  };
  const drainShards = async (id: string): Promise<void> => {
    for (const shard of shards.splice(0)) {
      // oxlint-disable-next-line no-await-in-loop -- shards in plan order
      await run(id, db, shard);
    }
  };
  /** Deliver the build's job, then every shard it handed out. */
  const deliver = async (id: string): Promise<void> => {
    await run(id);
    await drainShards(id);
  };
  const retry = async (id: string): Promise<void> => {
    await builds.resetStatus(id, "pending");
    await deliver(id);
  };
  const rowsOf = async (id: string) =>
    (await new SnapshotModel(db).listByBuild(id)).toSorted((x, y) =>
      x.storyId.localeCompare(y.storyId),
    );
  const baselines = async () => await new BaselineModel(db).list(project.id);
  const build = await newBuild("main");
  /** Run the build's job (or its first shard) on a worker that dies after storing `after` rows. */
  const killWhileStoring = async (after: number): Promise<void> => {
    const died = Promise.withResolvers<true>();
    const dying = dyingWhileStoring(await connect(), after, () => {
      died.resolve(true);
    });
    if (mode.sharded) await run(build.id);
    // The dead worker never settles; anything that settles first is a failure of the test.
    const ended = run(build.id, dying, shards[0]).then(() => false);
    expect(await Promise.race([died.promise, ended])).toBe(true);
  };
  return {
    db,
    storage,
    objects,
    project,
    builds,
    build,
    newBuild,
    renders,
    shards,
    run,
    drainShards,
    deliver,
    retry,
    rowsOf,
    baselines,
    killWhileStoring,
  };
}

const all = (value: string) => STORIES.map(() => value);
const statuses = (rows: Snapshot[]) => rows.map((row) => row.status);

describe.each([
  ["in one piece", false],
  ["in shards", true],
])("capturing a build again, %s", (_label, sharded) => {
  it("retries an approved default-branch build: same baselines, and its own image is no change", async () => {
    const w = await world({ sharded });
    w.renders.a11y = ["color-contrast (serious): text is too light"];
    await w.deliver(w.build.id);
    expect(await w.builds.get(w.build.id)).toMatchObject({ status: "approved", snapshotCount: 5 });
    const first = await w.rowsOf(w.build.id);
    const before = await w.baselines();
    const stored = new Map(w.objects);

    await w.retry(w.build.id);

    const rows = await w.rowsOf(w.build.id);
    expect(await w.builds.get(w.build.id)).toMatchObject({
      status: "approved",
      snapshotCount: 5,
      changedCount: 0,
    });
    expect(rows.map((row) => row.storyId)).toEqual(STORIES);
    expect(statuses(rows)).toEqual(all("unchanged"));
    expect(rows.some((row) => first.some((old) => old.id === row.id))).toBe(false);
    // The same baselines (image, source build, version), naming the snapshots that now show them.
    const idOf = new Map(rows.map((row) => [row.storyId, row.id]));
    expect(before).toHaveLength(5);
    expect(await w.baselines()).toEqual(
      before.map((row) => Object.assign(row, { snapshotId: idOf.get(row.storyId) })),
    );
    for (const [path, bytes] of stored) expect(w.objects.get(path)).toEqual(bytes);
  });

  it("moves the default-branch baseline when the retry renders another image", async () => {
    const w = await world({ sharded });
    await w.deliver(w.build.id);
    w.renders.imageOf = (id) => (id === STORIES[0] ? "other" : id);
    await w.retry(w.build.id);

    const [changed, ...rest] = await w.rowsOf(w.build.id);
    expect(changed).toMatchObject({ status: "approved", diffPassed: false });
    expect(statuses(rest)).toEqual(rest.map(() => "unchanged"));
    const moved = (await w.baselines()).find((row) => row.storyId === STORIES[0]);
    expect(moved).toMatchObject({
      snapshotId: changed?.id,
      screenshotPath: changed?.screenshotPath,
      sourceBuildId: w.build.id,
    });
  });

  it("retries a reviewed feature build: approvals hold through baselines, a rejection is asked again", async () => {
    const w = await world({ sharded });
    await w.deliver(w.build.id);
    w.renders.imageOf = (id) => `feature ${id}`;
    const feature = await w.newBuild("feature");
    await w.deliver(feature.id);
    const [approved, rejected] = await w.rowsOf(feature.id);
    if (!approved || !rejected) throw new Error("no snapshots");
    expect(approved.status).toBe("changed");
    const snapshots = new SnapshotModel(w.db);
    await snapshots.review(approved.id, "approved", "someone");
    await new BaselineModel(w.db, undefined, w.storage).upsert(
      w.project.id,
      approved.storyId,
      "desktop",
      "feature",
      approved.id,
      approved.screenshotPath,
    );
    await snapshots.review(rejected.id, "rejected", "someone");
    const mainBefore = (await w.baselines()).filter((row) => row.branch === "main");

    await w.retry(feature.id);

    const rows = await w.rowsOf(feature.id);
    expect(statuses(rows)).toEqual(["unchanged", "changed", "changed", "changed", "changed"]);
    expect(rows.every((row) => row.reviewedBy === null)).toBe(true);
    expect((await w.builds.get(feature.id))?.status).toBe("reviewing");
    const after = await w.baselines();
    expect(after.filter((row) => row.branch === "main")).toEqual(mainBefore);
    expect(after.find((row) => row.branch === "feature")).toMatchObject({
      snapshotId: rows[0]?.id,
      screenshotPath: approved.screenshotPath,
    });
  });

  it("retries a failed build", async () => {
    const w = await world({ sharded });
    w.renders.failing.add("button--c");
    await w.deliver(w.build.id);
    expect(await w.builds.get(w.build.id)).toMatchObject({ status: "failed", snapshotCount: 4 });
    w.renders.failing.clear();
    await w.retry(w.build.id);
    expect(await w.builds.get(w.build.id)).toMatchObject({ status: "approved", snapshotCount: 5 });
  });

  it("retries a cancelled build that had stored some snapshots", async () => {
    const w = await world({ sharded });
    await w.killWhileStoring(1);
    await w.builds.setStatus(w.build.id, "cancelled");
    w.shards.splice(0);
    expect(await w.rowsOf(w.build.id)).not.toHaveLength(0);
    await w.retry(w.build.id);
    expect(await w.builds.get(w.build.id)).toMatchObject({ status: "approved", snapshotCount: 5 });
  });

  it("recovers when a worker is killed while it stores snapshots", async () => {
    const w = await world({ sharded });
    await w.killWhileStoring(1);
    await (sharded ? w.drainShards(w.build.id) : w.deliver(w.build.id));

    expect(await w.builds.get(w.build.id)).toMatchObject({ status: "approved", snapshotCount: 5 });
    expect((await w.rowsOf(w.build.id)).map((row) => row.storyId)).toEqual(STORIES);
    expect(await w.baselines()).toHaveLength(5);
    const open = (await new CaptureAttemptModel(w.db).listByBuild(w.build.id)).filter(
      (attempt) => attempt.status === "queued" || attempt.status === "running",
    );
    expect(open).toEqual([]);
  });

  it("keeps the newer worker's snapshots when one that lost its lease resumes late", async () => {
    const w = await world({ sharded });
    const clock = { now: Date.now() };
    const queue = createDatabaseCaptureQueue(w.db, {
      leaseMs: 60_000,
      retries: 2,
      now: () => clock.now,
    });
    await queue.enqueue({ buildId: w.build.id });
    const older = await queue.poll();
    let stored: Snapshot[] = [];

    const stalling = stallingBeforeTheClear(await connect(), async () => {
      clock.now += 60_001;
      const newer = await queue.poll();
      if (!newer) throw new Error("the job was not redelivered");
      await w.run(w.build.id, w.db, undefined, newer.attempts, newer.receipt);
      await w.drainShards(w.build.id);
      await queue.ack(newer);
      stored = await w.rowsOf(w.build.id);
    });
    await expect(
      w.run(w.build.id, stalling, undefined, older?.attempts, older?.receipt),
    ).rejects.toMatchObject({ name: "JobHoldLostError" });

    expect(stored).toHaveLength(5);
    expect(await w.rowsOf(w.build.id)).toEqual(stored);
    expect(w.shards).toEqual([]);
    expect(await w.builds.get(w.build.id)).toMatchObject({ status: "approved", snapshotCount: 5 });
    const attempts = await new CaptureAttemptModel(w.db).listByBuild(w.build.id);
    expect(attempts.at(-1)?.status).toBe("completed");
  });

  it("keeps the comments on a replaced snapshot, on its story", async () => {
    const w = await world({ sharded });
    await w.deliver(w.build.id);
    const [row] = await w.rowsOf(w.build.id);
    const comments = new CommentModel(w.db);
    const onSnapshot = await comments.create(w.project.id, w.build.id, null, {
      body: "the label is cut off",
      snapshotId: row?.id ?? "",
      kind: "change_request",
    });
    const onBuild = await comments.create(w.project.id, w.build.id, null, { body: "hello" });

    await w.retry(w.build.id);

    const kept = await comments.listByBuild(w.build.id);
    expect(kept).toHaveLength(2);
    expect(kept).toContainEqual({ ...onSnapshot, snapshotId: null, storyId: row?.storyId });
    expect(kept).toContainEqual(onBuild);
  });

  it("drops the cached insight of the replaced result", async () => {
    const w = await world({ sharded });
    await w.deliver(w.build.id);
    const insights = new InsightModel(w.db);
    await insights.start({
      projectId: w.project.id,
      buildId: w.build.id,
      kind: "triage",
      windowKey: null,
      inputHash: "h",
      profile: "p",
      model: "m",
      promptVersion: "1",
    });
    await w.retry(w.build.id);
    expect(await insights.listForBuild(w.build.id)).toEqual([]);
  });
});

describe("capturing a build again in one piece", () => {
  it("ends approved when the first attempt throws and its retry succeeds", async () => {
    const w = await world({ sharded: false });
    w.renders.before = async () => await Promise.reject(new Error("browser crashed"));
    await expect(w.run(w.build.id, w.db, undefined, 0)).rejects.toThrow("browser crashed");
    expect((await w.builds.get(w.build.id))?.status).toBe("capturing");
    w.renders.before = undefined;
    await w.run(w.build.id, w.db, undefined, 1);
    expect(await w.builds.get(w.build.id)).toMatchObject({ status: "approved", snapshotCount: 5 });
    const attempts = await new CaptureAttemptModel(w.db).listByBuild(w.build.id);
    expect(attempts.map((attempt) => attempt.status)).toEqual(["failed", "completed"]);
  });

  it("stays cancelled when the cancel lands between an attempt and its retry", async () => {
    const w = await world({ sharded: false });
    w.renders.before = async () => await Promise.reject(new Error("browser crashed"));
    await expect(w.run(w.build.id, w.db, undefined, 0)).rejects.toThrow("browser crashed");
    await w.builds.setStatus(w.build.id, "cancelled");
    w.renders.before = undefined;
    await w.run(w.build.id, w.db, undefined, 1);
    expect(await w.builds.get(w.build.id)).toMatchObject({ status: "cancelled" });
    expect(await w.rowsOf(w.build.id)).toEqual([]);
  });

  it("leaves the earlier result readable when the retry never gets to store", async () => {
    const w = await world({ sharded: false });
    await w.deliver(w.build.id);
    const first = await w.rowsOf(w.build.id);
    w.renders.before = async () => await Promise.reject(new Error("browser crashed"));
    await expect(w.retry(w.build.id)).rejects.toThrow("browser crashed");
    expect(await w.rowsOf(w.build.id)).toEqual(first);
  });

  it.each(["cancelled", "retried"] as const)(
    "touches no row once the build was %s while it rendered",
    async (how) => {
      const w = await world({ sharded: false });
      await w.deliver(w.build.id);
      const first = await w.rowsOf(w.build.id);
      w.renders.before = async () => {
        await (how === "cancelled"
          ? w.builds.setStatus(w.build.id, "cancelled")
          : w.builds.resetStatus(w.build.id, "pending"));
      };
      await expect(w.retry(w.build.id)).rejects.toThrow("cancelled or retried");
      expect(await w.rowsOf(w.build.id)).toEqual(first);
      expect((await w.builds.get(w.build.id))?.status).toBe(
        how === "cancelled" ? "cancelled" : "pending",
      );
    },
  );
});
