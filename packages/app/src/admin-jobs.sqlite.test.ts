import { createShelfLogger } from "@storyshelf/core/logger";
import { CaptureJobModel } from "@storyshelf/core/models";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { describe, expect, it } from "vitest";
import { adminJobsView, jobsSummary } from "./admin-jobs-data.ts";

const NOW = new Date();
const minutesAgo = (minutes: number): string =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

/** A real in-memory SQLite database with the schema applied. */
async function realDatabase() {
  const db = createSqliteDatabase(":memory:");
  await db.lifecycle?.setup({ config: {}, logger: createShelfLogger({ level: "silent" }) });
  return db;
}

describe("the Jobs queries on real SQLite", () => {
  it("counts exhausted jobs, flags an old queued job against the lease and redacts errors", async () => {
    const db = await realDatabase();
    const jobs = new CaptureJobModel(db);
    await jobs.create({ id: "q", kind: "capture", maxAttempts: 2 }, minutesAgo(10));
    await jobs.create(
      { id: "f", kind: "capture", buildId: "none", maxAttempts: 2 },
      minutesAgo(30),
    );
    await db.update(db.tables.captureJobs, "f", { attempt: 2 });
    await jobs.finishJob(
      "f",
      "failed",
      minutesAgo(20),
      "failed at https://x.test/cb?token=hunter2abc",
    );
    await jobs.create({ id: "early", kind: "capture", maxAttempts: 3 }, minutesAgo(30));
    await db.update(db.tables.captureJobs, "early", { attempt: 2 });
    await jobs.finishJob("early", "failed", minutesAgo(20), "gave up");

    const view = await adminJobsView(db, NOW, null, { leaseSeconds: 60 });
    expect(view.exhausted.total).toBe(1);
    expect(view.exhausted.rows[0]?.error).not.toContain("hunter2abc");
    expect(view.queues[0]).toMatchObject({ queued: 1, exhausted24h: 1 });

    expect(await jobsSummary(db, NOW, 60)).toMatchObject({ queued: 1, warn: true });
    expect((await jobsSummary(db, NOW, 3600)).warn).toBe(true);
  });

  it("stays calm when nothing is old or failed", async () => {
    const db = await realDatabase();
    await new CaptureJobModel(db).create(
      { id: "q", kind: "notify", maxAttempts: 2 },
      minutesAgo(1),
    );
    expect(await jobsSummary(db, NOW, 300)).toMatchObject({ queued: 1, warn: false });
  });

  it("uses the configured lease: a two-minute-old job warns on 60 s but not on the default", async () => {
    const db = await realDatabase();
    await new CaptureJobModel(db).create(
      { id: "q", kind: "capture", maxAttempts: 2 },
      minutesAgo(2),
    );
    expect((await jobsSummary(db, NOW, 60)).warn).toBe(true);
    expect((await jobsSummary(db, NOW)).warn).toBe(false);
  });
});
