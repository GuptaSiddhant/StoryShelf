import { describe, expect, it } from "vitest";
import { BuildModel } from "../models/build.ts";
import { CaptureAttemptModel } from "../models/capture-attempt.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import { makeCaptureContext } from "../test-helpers/capture-context.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { closeEarlierAttempts, dropEarlierResult } from "./earlier-run.ts";

async function target(snapshots: number) {
  const ctx = await makeCaptureContext();
  const { db, build } = ctx;
  const model = new SnapshotModel(db);
  for (let index = 0; index < snapshots; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- rows in order
    await model.create(ctx.project.id, build.id, {
      storyId: `s${String(index)}`,
      storyName: "s",
      storyTitle: "S",
      viewportName: "desktop",
      viewportWidth: 1,
      viewportHeight: 1,
      screenshotPath: "/s.png",
    });
  }
  const options = { db, tables: db.tables };
  const count = async () => (await model.listByBuild(build.id)).length;
  return { db, builds: new BuildModel(db), run: { options, build }, build, count };
}

// The full behaviour, on a real database, is in `packages/app/src/recapture.sqlite.test.ts`.
describe("dropEarlierResult", () => {
  it("removes the build's snapshots for the run the build is at", async () => {
    const { run, count } = await target(2);
    await dropEarlierResult(run);
    expect(await count()).toBe(0);
  });

  it("does nothing for a first run, even one that was cancelled meanwhile", async () => {
    const { run, builds, build } = await target(0);
    await builds.setStatus(build.id, "cancelled");
    await expect(dropEarlierResult(run)).resolves.toBeUndefined();
  });

  it.each(["cancelled", "retried"])(
    "stops a run whose build was %s, and keeps the rows",
    async (how) => {
      const { run, builds, build, count } = await target(2);
      await (how === "cancelled"
        ? builds.setStatus(build.id, "cancelled")
        : builds.resetStatus(build.id, "pending"));
      await expect(dropEarlierResult(run)).rejects.toBeInstanceOf(JobAbortedError);
      expect(await count()).toBe(2);
    },
  );
});

describe("closeEarlierAttempts", () => {
  it("closes every open attempt but this run's own", async () => {
    const { db, run, build } = await target(0);
    const attempts = new CaptureAttemptModel(db);
    await attempts.startAttempt("p1", build.id);
    const own = await attempts.startAttempt("p1", build.id);
    await closeEarlierAttempts(run, own.id, "superseded");
    expect((await attempts.listByBuild(build.id)).map((row) => [row.status, row.error])).toEqual([
      ["cancelled", "superseded"],
      ["queued", null],
    ]);
  });

  it("leaves a newer run's attempt alone", async () => {
    const { db, run, builds, build } = await target(0);
    await builds.resetStatus(build.id, "pending");
    const attempts = new CaptureAttemptModel(db);
    await attempts.startAttempt("p1", build.id);
    await closeEarlierAttempts(run, undefined, "superseded");
    expect((await attempts.listByBuild(build.id))[0]?.status).toBe("queued");
  });
});
