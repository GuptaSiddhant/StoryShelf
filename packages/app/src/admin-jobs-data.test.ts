import { CaptureJobModel } from "@storyshelf/core/models";
import { makeDatabase } from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import { adminJobsView, jobsSummary, TOP_EXHAUSTED } from "./admin-jobs-data.ts";

const NOW = new Date("2026-01-02T12:00:00.000Z");
const RECENT = "2026-01-02T11:59:00.000Z";
const STALE = "2026-01-02T09:00:00.000Z";

describe("jobsSummary", () => {
  it("is calm for a fresh queue", async () => {
    const { db } = makeDatabase();
    await new CaptureJobModel(db).create({ id: "a", kind: "capture", maxAttempts: 2 }, RECENT);
    expect(await jobsSummary(db, NOW)).toEqual({ queued: 1, oldestAgeSecs: 60, warn: false });
  });

  it("warns when the oldest job is older than the lease", async () => {
    const { db } = makeDatabase();
    await new CaptureJobModel(db).create({ id: "a", kind: "notify", maxAttempts: 2 }, STALE);
    expect((await jobsSummary(db, NOW)).warn).toBe(true);
  });

  it("warns when a job ran out of retries and redacts its error", async () => {
    const { db } = makeDatabase();
    const jobs = new CaptureJobModel(db);
    await jobs.create({ id: "x", kind: "capture", maxAttempts: 1 }, RECENT);
    await db.update(db.tables.captureJobs, "x", { attempt: 1 });
    await jobs.finishJob(
      "x",
      "failed",
      RECENT,
      "boom /_s/sst_abcdefghijklmnopqrstuvwxyz0123456789/",
    );
    expect((await jobsSummary(db, NOW)).warn).toBe(true);
    const view = await adminJobsView(db, NOW, null);
    expect(view.exhausted.total).toBe(1);
    expect(view.exhausted.pageSize).toBe(TOP_EXHAUSTED);
    expect(view.exhausted.rows[0]?.error).not.toContain("abcdefghijklmnop");
  });
});
