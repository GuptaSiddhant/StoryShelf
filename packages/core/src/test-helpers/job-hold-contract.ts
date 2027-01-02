/**
 * Shared conformance tests of a handler's writes (#1192): each model given a `JobHold` writes while
 * its attempt holds the job and changes nothing once a later attempt does. Every case runs the
 * adapter's own SQL, since the condition is a subquery on `capture_jobs` inside the same `UPDATE`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { createShelfLogger } from "../logger.ts";
import { BuildModel } from "../models/build.ts";
import { CaptureJobModel } from "../models/capture-job.ts";
import { CaptureShardModel } from "../models/capture-shard.ts";
import { CommentModel } from "../models/comment.ts";
import { JobHoldLostError } from "../models/job-hold-lost.ts";
import { JobHold } from "../models/job-hold.ts";
import { NotificationChannelModel } from "../models/notification-channel.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import { ulid } from "../utils/ulid.ts";
import { createTestBuild, createTestProject } from "./create-project.ts";

/** Build the adapter under test (sync or async factories both work). */
export type JobHoldDatabaseFactory = () => DatabaseAdapter | Promise<DatabaseAdapter>;

const now = (): string => new Date().toISOString();

/** A job on attempt 2, the hold of that attempt, and the one of the attempt before it. */
interface World {
  db: DatabaseAdapter;
  jobs: CaptureJobModel;
  jobId: string;
  projectId: string;
  buildId: string;
  current: JobHold;
  stale: JobHold;
}

/** The suite's one database: starting an engine and migrating it is the slow part of these tests. */
type Shared = () => DatabaseAdapter;

const ENGINE_START_MS = 60_000;

function sharedDatabase(make: JobHoldDatabaseFactory): Shared {
  let db: DatabaseAdapter | undefined;
  beforeAll(async () => {
    db = await make();
    await db.lifecycle?.setup({ config: {}, logger: createShelfLogger({ level: "silent" }) });
  }, ENGINE_START_MS);
  afterAll(async () => {
    await db?.lifecycle?.teardown();
  });
  return () => db!;
}

/** A project, build and job of the test's own, so the tests can share the database. */
async function setUp(shared: Shared): Promise<World> {
  const db = shared();
  const project = await createTestProject(db, db.tables);
  const build = await createTestBuild(db, db.tables, project.id);
  const jobs = new CaptureJobModel(db);
  const jobId = ulid();
  await jobs.create({ id: jobId, kind: "capture", buildId: build.id, maxAttempts: 3 }, now());
  await jobs.markRunning(jobId, 1, now());
  await jobs.markRunning(jobId, 2, now());
  return {
    db,
    jobs,
    jobId,
    projectId: project.id,
    buildId: build.id,
    current: new JobHold(db, { jobId, attempt: 2 }),
    stale: new JobHold(db, { jobId, attempt: 1 }),
  };
}

/** One fenced write: what it needs first, the write itself, and the row it must leave alone. */
interface FencedWrite {
  name: string;
  /** Returns the id the write acts on. */
  prepare: (w: World) => Promise<string>;
  write: (w: World, id: string, hold: JobHold) => Promise<unknown>;
  read: (w: World, id: string) => Promise<unknown>;
}

const builds = (w: World, hold?: JobHold): BuildModel =>
  new BuildModel(w.db, undefined, undefined, hold);
const shards = (w: World, hold?: JobHold): CaptureShardModel =>
  new CaptureShardModel(w.db, undefined, hold);

const capturing = async (w: World): Promise<string> => {
  await builds(w).setStatus(w.buildId, "capturing");
  return w.buildId;
};
const readBuild = async (w: World, id: string): Promise<unknown> => await builds(w).get(id);
const readShard = async (w: World, id: string): Promise<unknown> => await shards(w).get(id);

async function oneShard(w: World): Promise<string> {
  const plan = { attemptId: null, payload: "{}", result: "{}" };
  const [shard] = await shards(w).createPlan(w.projectId, w.buildId, plan, [{ payload: "{}" }]);
  return shard!.id;
}

const SNAPSHOT = {
  storyId: "button--primary",
  storyName: "Primary",
  storyTitle: "Button",
  viewportName: "desktop",
  viewportWidth: 1280,
  viewportHeight: 720,
  screenshotPath: "shots/a.png",
};

async function oneSnapshot(w: World): Promise<string> {
  return (await new SnapshotModel(w.db).create(w.projectId, w.buildId, SNAPSHOT)).id;
}

async function oneChannel(w: World): Promise<string> {
  const row = await w.db.insert(w.db.tables.notificationChannels, {
    id: ulid(),
    projectId: w.projectId,
    provider: "slack",
    config: "{}",
    enabled: true,
    createdAt: now(),
    updatedAt: now(),
  } as never);
  return (row as { id: string }).id;
}

const STATUS_WRITES: FencedWrite[] = [
  {
    name: "a build's status",
    prepare: capturing,
    write: async (w, id, hold) => await builds(w, hold).setStatus(id, "failed"),
    read: readBuild,
  },
  {
    name: "a build's final status",
    prepare: capturing,
    write: async (w, id, hold) => await builds(w, hold).setStatusAtGeneration(id, "reviewing", 0),
    read: readBuild,
  },
  {
    name: "the failure of a build the job owns",
    prepare: async (w) => {
      await builds(w).stampCaptureJob(w.buildId, w.jobId, 0);
      return await capturing(w);
    },
    write: async (w, id, hold) => await builds(w, hold).failIfOwnedBy(id, w.jobId),
    read: readBuild,
  },
];

const FIELD_WRITES: FencedWrite[] = [
  {
    name: "a build's snapshot counts",
    prepare: async (w) => {
      await oneSnapshot(w);
      return w.buildId;
    },
    write: async (w, id, hold) => await builds(w, hold).updateCounts(id),
    read: readBuild,
  },
  {
    name: "a build's test results",
    prepare: capturing,
    write: async (w, id, hold) => await builds(w, hold).setTestResults(id, [{ id: "a" }]),
    read: readBuild,
  },
  {
    name: "a build's branch standing",
    prepare: capturing,
    write: async (w, id, hold) =>
      await builds(w, hold).setBranchStanding(id, { isDefault: true, verification: "verified" }),
    read: readBuild,
  },
  {
    name: "the release of a build's manifest claim",
    prepare: async (w) => {
      await builds(w).claimManifest(w.buildId, "sha-a");
      return w.buildId;
    },
    write: async (w, id, hold) => {
      await builds(w, hold).releaseManifest(id, "sha-a");
    },
    read: readBuild,
  },
  {
    name: "a snapshot's flag",
    prepare: oneSnapshot,
    write: async (w, id, hold) =>
      await new SnapshotModel(w.db, undefined, hold).update(id, { unstable: true }),
    read: async (w, id) => await new SnapshotModel(w.db).get(id),
  },
  {
    name: "a channel's delivery outcome",
    prepare: oneChannel,
    write: async (w, id, hold) => {
      const channels = new NotificationChannelModel(w.db);
      await channels.recordOutcome(id, "refused", undefined, hold);
    },
    read: async (w, id) => await new NotificationChannelModel(w.db).get(id),
  },
];

const SHARD_WRITES: FencedWrite[] = (
  [
    ["start", async (model, id) => await model.markRunning(id)],
    ["retry", async (model, id) => await model.retry(id, "boom")],
    ["failure", async (model, id) => await model.fail(id, "boom")],
    ["result", async (model, id) => await model.complete(id, '{"captured":1}')],
  ] as const satisfies readonly (readonly [
    string,
    (model: CaptureShardModel, id: string) => Promise<void>,
  ])[]
).map(([name, write]) => ({
  name: `a shard's ${name}`,
  prepare: oneShard,
  write: async (w, id, hold) => {
    await write(shards(w, hold), id);
  },
  read: readShard,
}));

/** Run the contract against a factory; the in-memory fake has no unique indexes, every database does. */
export function jobHoldContractSuite(label: string, make: JobHoldDatabaseFactory): void {
  describe(`job hold contract: ${label}`, () => {
    const shared = sharedDatabase(make);
    it.each([...STATUS_WRITES, ...FIELD_WRITES, ...SHARD_WRITES])(
      "writes $name for the attempt that holds the job, and nothing for an earlier one",
      async ({ prepare, write, read }) => {
        const w = await setUp(shared);
        const id = await prepare(w);
        const before = await read(w, id);

        await write(w, id, w.stale);
        expect(await read(w, id)).toEqual(before);

        await write(w, id, w.current);
        expect(await read(w, id)).not.toEqual(before);
      },
    );
    holdCases(shared);
    finalizeClaimCases(shared);
    snapshotCases(shared);
    replacedSnapshotCase(shared);
  });
}

function holdCases(shared: Shared): void {
  it("is lost to a later attempt, to the job's end and to a requeue, and kept by an exhausted-hook run", async () => {
    const w = await setUp(shared);
    expect(await w.stale.lost()).toBe(true);
    expect(await w.current.lost()).toBe(false);
    await expect(w.stale.check()).rejects.toThrow(JobHoldLostError);

    await w.jobs.markExhausting(w.jobId, 4, "lease expired", now());
    const hook = new JobHold(w.db, { jobId: w.jobId, attempt: 4 });
    expect([await w.current.lost(), await hook.lost()]).toEqual([true, false]);
    await capturing(w);
    expect((await builds(w, hook).setStatus(w.buildId, "failed")).status).toBe("failed");

    await w.jobs.finishJob(w.jobId, "failed", now(), "lease expired", 4);
    expect(await hook.lost()).toBe(true);
  });

  it("is lost once the job was queued again", async () => {
    const w = await setUp(shared);
    await w.jobs.requeue(w.jobId, now(), "boom", now(), 2);
    expect(await w.current.lost()).toBe(true);
    await capturing(w);
    expect((await builds(w, w.current).setStatus(w.buildId, "failed")).status).toBe("capturing");
  });
}

function finalizeClaimCases(shared: Shared): void {
  it("lets a later attempt take over the finalize claim of an earlier one at once, and only once", async () => {
    const w = await setUp(shared);
    await oneShard(w);
    const older = shards(w, w.stale);
    expect(await older.claimFinalize(w.projectId, w.buildId)).toBe(true);
    // Another job's run waits for the claim to go stale, as before.
    expect(await shards(w).claimFinalize(w.projectId, w.buildId)).toBe(false);

    const newer = shards(w, w.current);
    expect(await newer.claimFinalize(w.projectId, w.buildId)).toBe(true);
    const claimed = await shards(w).get(`${w.buildId}:finalize`);

    // What the older run does with "its" claim changes nothing.
    await older.releaseFinalize(w.buildId);
    await older.finishFinalize(w.buildId);
    expect(await shards(w).get(`${w.buildId}:finalize`)).toEqual(claimed);

    await newer.finishFinalize(w.buildId);
    expect(await shards(w).get(`${w.buildId}:finalize`)).toMatchObject({ status: "done" });
  });

  it("gives a finalize claim up so that exactly one of the next runs takes it", async () => {
    const w = await setUp(shared);
    await oneShard(w);
    const first = shards(w, w.current);
    expect(await first.claimFinalize(w.projectId, w.buildId)).toBe(true);
    await first.releaseFinalize(w.buildId);

    const takers = await Promise.all(
      Array.from({ length: 4 }, async () => await shards(w).claimFinalize(w.projectId, w.buildId)),
    );

    expect(takers.filter(Boolean)).toHaveLength(1);
  });
}

function snapshotCases(shared: Shared): void {
  it("keeps the snapshot of the run that holds the job, and none of a run that lost it", async () => {
    const w = await setUp(shared);
    const model = (hold: JobHold): SnapshotModel => new SnapshotModel(w.db, undefined, hold);
    const shots = async (): Promise<string[]> =>
      (await new SnapshotModel(w.db).listByBuild(w.buildId)).map((row) => row.screenshotPath);
    const older = { ...SNAPSHOT, screenshotPath: "shots/older.png" };
    const newer = { ...SNAPSHOT, screenshotPath: "shots/newer.png" };

    await expect(model(w.stale).create(w.projectId, w.buildId, older)).rejects.toThrow(
      JobHoldLostError,
    );
    expect(await shots()).toEqual([]);

    await model(w.current).create(w.projectId, w.buildId, newer);
    await expect(model(w.stale).create(w.projectId, w.buildId, older)).rejects.toThrow(
      JobHoldLostError,
    );
    expect(await shots()).toEqual(["shots/newer.png"]);
  });
}

function replacedSnapshotCase(shared: Shared): void {
  it("replaces a snapshot an earlier attempt left in the way of the holder's", async () => {
    const w = await setUp(shared);
    const comments = new CommentModel(w.db);
    const comment = await comments.create(w.projectId, w.buildId, null, {
      body: "cut off",
      snapshotId: await oneSnapshot(w),
    });
    const other = { ...SNAPSHOT, viewportName: "mobile" };
    await new SnapshotModel(w.db).create(w.projectId, w.buildId, other);

    const held = new SnapshotModel(w.db, undefined, w.current);
    const written = await held.create(w.projectId, w.buildId, {
      ...SNAPSHOT,
      screenshotPath: "shots/newer.png",
    });

    const rows = await held.listByBuild(w.buildId);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.viewportName === "desktop")?.id).toBe(written.id);
    // A comment on the replaced row stays, on its story.
    expect(await comments.listByBuild(w.buildId)).toMatchObject([
      { id: comment.id, snapshotId: null, storyId: SNAPSHOT.storyId },
    ]);
    // Without a hold nobody may say the row is a leftover: the conflict is an error, as before.
    await expect(oneSnapshot(w)).rejects.toThrow();
  });
}
