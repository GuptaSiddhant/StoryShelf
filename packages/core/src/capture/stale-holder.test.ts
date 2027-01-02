/**
 * Two handlers of one capture job (#1192): the older one's lease ran out while it rendered, another
 * instance runs the job, and the older one comes back late, before or after the newer one ends.
 */
import AdmZip from "adm-zip";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CaptureRunner } from "../adapters/capture-runner.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { stubLogger, type StubLogger } from "../jobs/consumer/test-fixtures.ts";
import type { ConsumerJob } from "../jobs/consumer/types.ts";
import { createDatabaseCaptureQueue } from "../jobs/db-queue/index.ts";
import type { DatabaseCaptureQueue } from "../jobs/db-queue/index.ts";
import { BuildModel } from "../models/build.ts";
import { CaptureShardModel } from "../models/capture-shard.ts";
import { JobHoldLostError } from "../models/job-hold-lost.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import { createTestProject } from "../test-helpers/create-project.ts";
import { makeDatabase, makeStorage } from "../test-helpers/fake-adapters.ts";
import { pngImageEngine } from "../test-helpers/png-image-engine.ts";
import { storybookZipPath } from "../utils/paths.ts";
import { createCaptureHandler } from "./capture-handler.ts";

const LEASE_MS = 60_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let scratchDir = "";
beforeEach(async () => {
  scratchDir = await mkdtemp(join(tmpdir(), "storyshelf-stale-"));
});
afterEach(async () => {
  await rm(scratchDir, { recursive: true, force: true });
});

function zipOfStories(count: number): Buffer {
  const entries = Object.fromEntries(
    Array.from({ length: count }, (_unused, index) => {
      const id = `button--story-${String(index).padStart(2, "0")}`;
      const entry = { id, name: id, title: "Button", importPath: "./B.stories.tsx", type: "story" };
      return [id, entry];
    }),
  );
  const zip = new AdmZip();
  zip.addFile("index.json", Buffer.from(JSON.stringify({ v: 4, entries })));
  return zip.toBuffer();
}

/**
 * A runner that waits for `before` once its render has begun (once: a crashed render is tried
 * again); each instance marks its own pixels.
 */
function runnerOf(mark: string, before?: () => Promise<void>): CaptureRunner {
  let waited: Promise<void> | undefined;
  return {
    metadata: { name: "Fake", version: "0.0.0", kind: "fake", category: "capture-runner" },
    images: pngImageEngine(),
    cancel: async () => {},
    render: async (input) => {
      waited ??= before?.();
      await waited;
      for (const story of input.stories) {
        // oxlint-disable-next-line no-await-in-loop -- one capture at a time
        await input.onCapture?.({
          story,
          viewportName: "desktop",
          viewport: { name: "desktop", width: 1280, height: 720 },
          screenshot: Buffer.concat([PNG_SIGNATURE, Buffer.from(`${mark}:${story.id}`)]),
        });
      }
      return { captures: [], failures: [] };
    },
  };
}

interface World {
  db: DatabaseAdapter;
  buildId: string;
  queue: DatabaseCaptureQueue;
  advance: () => void;
  log: StubLogger;
  /** Run `job` on an instance whose runner marks its captures with `mark`. */
  run: (
    mark: string,
    job: ConsumerJob,
    before?: () => Promise<void>,
    over?: DatabaseAdapter,
  ) => Promise<void>;
  status: () => Promise<string | undefined>;
  /** Which instance's pixels each stored snapshot shows. */
  marks: () => Promise<string[]>;
}

async function world(stories = 2, shardSize?: number): Promise<World> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const project = await createTestProject(db, db.tables);
  const builds = new BuildModel(db);
  const build = await builds.create(project.id, { gitSha: "sha-1", gitBranch: "feature/x" });
  await storage.write(storybookZipPath(project.id, build.id), zipOfStories(stories));
  const clock = { now: Date.now() };
  const queue = createDatabaseCaptureQueue(db, {
    leaseMs: LEASE_MS,
    retries: 2,
    now: () => clock.now,
  });
  await queue.enqueue({ buildId: build.id });
  const log = stubLogger();
  return {
    db,
    buildId: build.id,
    queue,
    log,
    advance: () => {
      clock.now += LEASE_MS + 1;
    },
    run: async (mark, job, before, over = db) => {
      const handler = createCaptureHandler({
        db: over,
        storage,
        runner: runnerOf(mark, before),
        scratchDir: join(scratchDir, mark),
        logger: log.logger,
        maxRetries: 2,
        ...(shardSize === undefined ? {} : { shardSize }),
        enqueue: async (shard) => {
          await queue.enqueue(shard);
        },
      });
      const signal = new AbortController().signal;
      await handler.run(job, { logger: log.logger, touch: () => {}, signal });
    },
    status: async () => (await builds.get(build.id))?.status,
    marks: async () => {
      const rows = await new SnapshotModel(db).listByBuild(build.id);
      const shots = await Promise.all(
        rows.map(async (row) => await storage.read(row.screenshotPath)),
      );
      return shots.map((shot) => shot.subarray(PNG_SIGNATURE.length).toString().split(":")[0]!);
    },
  };
}

/** The line a run that lost its job leaves, once. */
function stopped(log: StubLogger): number {
  return log.calls.filter((call) => String(call.message).startsWith("handler stopped:")).length;
}

/** `db`, whose snapshots cannot be listed: the run that has it throws once it has rendered. */
function unreadable(db: DatabaseAdapter): DatabaseAdapter {
  const list: DatabaseAdapter["list"] = async (table, options) => {
    if (table === db.tables.snapshots) throw new Error("disk full");
    return await db.list(table, options);
  };
  return Object.assign(Object.create(db) as DatabaseAdapter, { list });
}

/** How the older run ends once it comes back. */
const ENDS: readonly (readonly [string, () => Promise<void>, boolean])[] = [
  [
    "reports crashed stories",
    async () => await Promise.reject(new Error("browser crashed")),
    false,
  ],
  ["throws", async () => await Promise.reject(new Error("browser crashed")), true],
  ["succeeds", async () => {}, false],
];

describe("a capture whose job another instance took over while it rendered", () => {
  it.each(ENDS)(
    "changes nothing when it %s while the newer run is rendering",
    async (...[, end, broken]) => {
      const w = await world();
      const older = (await w.queue.poll())!;
      let late: Promise<unknown> = Promise.resolve();

      const run = w.run(
        "older",
        older,
        async () => {
          w.advance();
          const newer = (await w.queue.poll())!;
          expect(newer.attempt).toBe(2);
          // The newer run is mid-render until the older one has come to its end.
          const resumed = Promise.withResolvers<null>();
          const rendering = Promise.withResolvers<null>();
          late = w.run("newer", newer, async () => {
            rendering.resolve(null);
            await resumed.promise;
          });
          await rendering.promise;
          setTimeout(() => {
            resumed.resolve(null);
          }, 50);
          await end();
        },
        broken ? unreadable(w.db) : w.db,
      );
      await expect(run).rejects.toThrow(JobHoldLostError);
      await late;

      expect(await w.status()).toBe("reviewing");
      expect(await w.marks()).toEqual(["newer", "newer"]);
      expect(stopped(w.log)).toBe(1);
    },
  );

  it.each(ENDS)(
    "keeps the newer run's outcome when it %s after that one ended",
    async (...[, end, broken]) => {
      const w = await world();
      const older = (await w.queue.poll())!;

      await expect(
        w.run(
          "older",
          older,
          async () => {
            w.advance();
            const newer = (await w.queue.poll())!;
            await w.run("newer", newer);
            await w.queue.ack(newer);
            await end();
          },
          broken ? unreadable(w.db) : w.db,
        ),
      ).rejects.toThrow(JobHoldLostError);

      expect(await w.status()).toBe("reviewing");
      expect(await w.marks()).toEqual(["newer", "newer"]);
      const build = await new BuildModel(w.db).get(w.buildId);
      expect(build).toMatchObject({ snapshotCount: 2, changedCount: 2 });
    },
  );
});

/** Plan the build into four shards, as a big build's own job does. */
async function planned(): Promise<World> {
  const w = await world(4, 1);
  const plan = (await w.queue.poll())!;
  await w.run("plan", plan);
  await w.queue.ack(plan);
  return w;
}

/** The next attempt of the job of `shard`; its siblings' jobs are claimed on the way. */
async function claimShard(w: World, shard: string | undefined): Promise<ConsumerJob> {
  for (let tries = 0; tries < 10; tries += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one claim after another
    const job = await w.queue.poll();
    if (job?.shard === shard) return job!;
  }
  throw new Error("the shard's job was not redelivered");
}

describe("a shard whose job another instance took over while it rendered", () => {
  it("neither fails the shard nor ends the build when it fails late on its last attempt", async () => {
    const w = await planned();
    const shards = new CaptureShardModel(w.db);
    const first = (await w.queue.poll())!;
    const finalTry = { ...first, attempts: 2 };

    await expect(
      w.run("older", finalTry, async () => {
        w.advance();
        const newer = await claimShard(w, first.shard);
        await shards.markRunning(newer.shard!);
        throw new Error("browser crashed");
      }),
    ).rejects.toThrow(JobHoldLostError);

    expect((await shards.get(first.shard!))?.status).toBe("running");
    expect(await w.status()).toBe("capturing");
  });

  it("leaves the newer run's rows and result alone when it finishes late", async () => {
    const w = await planned();
    const shards = new CaptureShardModel(w.db);
    const first = (await w.queue.poll())!;
    let result: string | null | undefined;

    await expect(
      w.run("older", first, async () => {
        w.advance();
        const newer = await claimShard(w, first.shard);
        await w.run("newer", newer);
        await w.queue.ack(newer);
        result = (await shards.get(first.shard!))?.result;
      }),
    ).rejects.toThrow(JobHoldLostError);

    expect((await shards.get(first.shard!))?.result).toBe(result);
    expect(new Set(await w.marks())).toEqual(new Set(["newer"]));
  });
});
