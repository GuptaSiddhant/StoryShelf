import { describe, expect, it } from "vitest";
import { stubLogger } from "../jobs/consumer/test-fixtures.ts";
import { createTestBuild, createTestProject } from "../test-helpers/create-project.ts";
import { makeDatabase } from "../test-helpers/fake-database.ts";
import { jobHoldContractSuite } from "../test-helpers/job-hold-contract.ts";
import { CaptureJobModel } from "./capture-job.ts";
import { JobHoldLostError } from "./job-hold-lost.ts";
import { JobHold, jobHoldOf, rethrowIfAbandoned } from "./job-hold.ts";
import { SnapshotModel } from "./snapshot.ts";

jobHoldContractSuite("fake database", () => makeDatabase().db);

const NOW = "2026-01-01T00:00:00.000Z";

async function jobOnAttempt(attempt: number) {
  const { db } = makeDatabase();
  const jobs = new CaptureJobModel(db);
  await jobs.create({ id: "J1", kind: "capture", buildId: "b1", maxAttempts: 3 }, NOW);
  await jobs.markRunning("J1", attempt, NOW);
  return { db, jobs };
}

describe("JobHold", () => {
  it("comes from a database job's receipt, and is absent for any other job", () => {
    const { db } = makeDatabase();
    expect(jobHoldOf(db, { receipt: "J1:2" })).toMatchObject({ jobId: "J1", attempt: 2 });
    expect(jobHoldOf(db, {})).toBeUndefined();
    expect(jobHoldOf(db, { receipt: "opaque" })).toBeUndefined();
  });

  it("says once that a later attempt holds the job, naming both", async () => {
    const { db } = await jobOnAttempt(2);
    const log = stubLogger();
    const hold = new JobHold(db, { jobId: "J1", attempt: 1 }, log.logger);

    expect([await hold.lost(), await hold.lost()]).toEqual([true, true]);

    expect(log.calls).toEqual([
      {
        level: "info",
        fields: { jobId: "J1", attempt: 1, status: "running", by: 2 },
        message: "handler stopped: a later attempt holds the job",
      },
    ]);
  });

  it("says that the job has ended when no later attempt took it", async () => {
    const { db, jobs } = await jobOnAttempt(1);
    await jobs.finishJob("J1", "cancelled", NOW);
    const log = stubLogger();

    expect(await new JobHold(db, { jobId: "J1", attempt: 1 }, log.logger).lost()).toBe(true);

    expect(log.calls.map((call) => call.message)).toEqual(["handler stopped: its job has ended"]);
  });

  it("reads the job once for all the rows that share a key", async () => {
    const { db } = await jobOnAttempt(1);
    let reads = 0;
    const counting = Object.assign(Object.create(db) as typeof db, {
      get: async (...args: Parameters<typeof db.get>) => {
        reads += 1;
        return await db.get(...args);
      },
    });
    const hold = new JobHold(counting, { jobId: "J1", attempt: 1 });

    await Promise.all([hold.checkOnce("a"), hold.checkOnce("a"), hold.checkOnce("b")]);
    await hold.checkOnce("a");

    expect(reads).toBe(2);
  });

  it("does not call the hold lost when the job cannot be read", async () => {
    const { db } = await jobOnAttempt(1);
    const broken = Object.assign(Object.create(db) as typeof db, {
      get: async () => {
        throw new Error("connection reset");
      },
    });
    const log = stubLogger();

    expect(await new JobHold(broken, { jobId: "J1", attempt: 1 }, log.logger).lost()).toBe(false);
    expect(log.calls.map((call) => call.level)).toEqual(["warn"]);
  });

  it("keeps a run's own failure its own while it holds the job", async () => {
    const { db } = await jobOnAttempt(2);
    const boom = new Error("boom");
    await rethrowIfAbandoned(boom, jobHoldOf(db, { receipt: "J1:2" }));
    await rethrowIfAbandoned(boom, jobHoldOf(db, {}));
    await expect(
      rethrowIfAbandoned(boom, new JobHold(db, { jobId: "J1", attempt: 1 })),
    ).rejects.toThrow(JobHoldLostError);
  });
});

const shot = (storyId: string) => ({
  storyId,
  storyName: storyId,
  storyTitle: "Button",
  viewportName: "desktop",
  viewportWidth: 1,
  viewportHeight: 1,
  screenshotPath: `${storyId}.png`,
});

describe("clearing a build's snapshots with a hold", () => {
  it("removes only rows from before the check, so a takeover right after it loses nothing", async () => {
    const { db } = await jobOnAttempt(1);
    const project = await createTestProject(db, db.tables);
    const build = await createTestBuild(db, db.tables, project.id);
    const anyone = new SnapshotModel(db);
    await anyone.create(project.id, build.id, shot("old"));
    const hold = new JobHold(db, { jobId: "J1", attempt: 1 });
    const check = hold.check.bind(hold);
    hold.check = async () => {
      await check();
      // The next attempt takes the job here and stores its first snapshot.
      await anyone.create(project.id, build.id, shot("new"));
    };

    await new SnapshotModel(db, undefined, hold).removeForBuild(build.id);

    expect((await anyone.listByBuild(build.id)).map((row) => row.storyId)).toEqual(["new"]);
  });
});
