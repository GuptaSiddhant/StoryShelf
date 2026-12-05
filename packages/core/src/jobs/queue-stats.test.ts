import { describe, expect, it } from "vitest";
import { attemptRowId, CaptureJobModel } from "../models/capture-job.ts";
import { makeDatabase } from "../test-helpers/fake-database.ts";
import { exhaustedJobs, queueStats } from "./queue-stats.ts";

const NOW = new Date("2026-01-02T12:00:00.000Z");
const RECENT = "2026-01-02T10:00:00.000Z";
const OLD = "2026-01-01T01:00:00.000Z";

/** A failed job that used `attempts` of `maxAttempts`, finished at `at`. */
async function failedJob(
  jobs: CaptureJobModel,
  db: ReturnType<typeof makeDatabase>["db"],
  id: string,
  at: string,
  attempts: number,
  maxAttempts = 2,
): Promise<void> {
  await jobs.create({ id, kind: "capture", buildId: "b1", maxAttempts }, at);
  await db.update(db.tables.captureJobs, id, { attempt: attempts });
  await jobs.finishJob(id, "failed", at, "boom");
}

/** A job whose single attempt's lease expired at `expiredAt`. */
async function expiredLease(
  jobs: CaptureJobModel,
  id: string,
  createdAt: string,
  expiredAt: string,
): Promise<void> {
  const job = await jobs.create({ id, kind: "capture", maxAttempts: 2 }, createdAt);
  await jobs.claim({ job, attempt: 1, owner: "o", leaseUntil: expiredAt }, createdAt);
  await jobs.finishAttempt(attemptRowId(id, 1), "expired", expiredAt);
}

describe("queueStats", () => {
  it("is all zero on an empty queue", async () => {
    const { db } = makeDatabase();
    const stats = await queueStats(db, NOW);
    expect(stats.map((s) => s.queue)).toEqual(["main", "notify"]);
    expect(stats[0]).toMatchObject({ queued: 0, running: 0, oldestQueuedAt: null });
  });

  it("counts queued and running jobs per queue and finds the oldest", async () => {
    const { db } = makeDatabase();
    const jobs = new CaptureJobModel(db);
    await jobs.create({ id: "a", kind: "capture", maxAttempts: 2, visibleAt: RECENT }, RECENT);
    await jobs.create({ id: "b", kind: "publish", maxAttempts: 2, visibleAt: OLD }, OLD);
    await jobs.create({ id: "c", kind: "notify", maxAttempts: 2 }, RECENT);
    await jobs.create({ id: "r", kind: "capture", maxAttempts: 2 }, RECENT);
    await jobs.create({ id: "e", kind: "publish", maxAttempts: 2 }, RECENT);
    await db.update(db.tables.captureJobs, "r", { status: "running", visibleAt: null });
    await db.update(db.tables.captureJobs, "e", { status: "exhausting", visibleAt: null });
    const [main, notify] = await queueStats(db, NOW);
    expect(main).toMatchObject({ queued: 2, running: 2, oldestQueuedAt: OLD });
    expect(notify).toMatchObject({ queued: 1, running: 0, oldestQueuedAt: RECENT });
  });

  it("skips the running and expired-lease counts for a summary", async () => {
    const { db } = makeDatabase();
    const jobs = new CaptureJobModel(db);
    await jobs.create({ id: "a", kind: "capture", maxAttempts: 2 }, RECENT);
    await jobs.create({ id: "r", kind: "capture", maxAttempts: 2 }, RECENT);
    await db.update(db.tables.captureJobs, "r", { status: "running", visibleAt: null });
    const [main] = await queueStats(db, NOW, { summaryOnly: true });
    expect(main).toMatchObject({ queued: 1, running: 0, leasesExpired24h: 0 });
  });

  it("counts a lease by when it expired, even for a job created before the window", async () => {
    const { db } = makeDatabase();
    const jobs = new CaptureJobModel(db);
    await expiredLease(jobs, "recent", RECENT, RECENT);
    await expiredLease(jobs, "longlived", "2026-01-01T09:00:00.000Z", RECENT);
    await expiredLease(jobs, "ninedays", "2025-12-24T09:00:00.000Z", RECENT);
    await expiredLease(jobs, "stale", OLD, OLD);
    const [main, notify] = await queueStats(db, NOW);
    expect(main?.leasesExpired24h).toBe(3);
    expect(notify?.leasesExpired24h).toBe(0);
  });

  it("counts only failed jobs that used every attempt, by when they finished", async () => {
    const { db } = makeDatabase();
    const jobs = new CaptureJobModel(db);
    await failedJob(jobs, db, "x", RECENT, 2);
    await failedJob(jobs, db, "old", OLD, 2);
    await failedJob(jobs, db, "early", RECENT, 1);
    await failedJob(jobs, db, "longago", RECENT, 2);
    await db.update(db.tables.captureJobs, "longago", { createdAt: "2025-12-01T00:00:00.000Z" });
    const [main] = await queueStats(db, NOW);
    expect(main?.exhausted24h).toBe(2);
  });
});

describe("exhaustedJobs", () => {
  it("pages the newest failures first with the total", async () => {
    const { db } = makeDatabase();
    const jobs = new CaptureJobModel(db);
    await failedJob(jobs, db, "first", "2026-01-02T08:00:00.000Z", 2);
    await failedJob(jobs, db, "second", "2026-01-02T09:00:00.000Z", 2);
    await failedJob(jobs, db, "third", "2026-01-02T10:00:00.000Z", 2);
    const one = await exhaustedJobs(db, NOW, { limit: 2, offset: 0 });
    expect(one.total).toBe(3);
    expect(one.rows.map((row) => row.id)).toEqual(["third", "second"]);
    const two = await exhaustedJobs(db, NOW, { limit: 2, offset: 2 });
    expect(two.rows.map((row) => row.id)).toEqual(["first"]);
  });
});
