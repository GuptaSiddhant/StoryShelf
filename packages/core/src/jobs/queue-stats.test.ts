import { describe, expect, it } from "vitest";
import { CaptureJobModel } from "../models/capture-job.ts";
import { makeDatabase } from "../test-helpers/fake-database.ts";
import { exhaustedJobs, queueStats } from "./queue-stats.ts";

const NOW = new Date("2026-01-02T12:00:00.000Z");
const RECENT = "2026-01-02T10:00:00.000Z";
const OLD = "2026-01-01T01:00:00.000Z";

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
    const [main, notify] = await queueStats(db, NOW);
    expect(main?.queued).toBe(2);
    expect(main?.oldestQueuedAt).toBe(OLD);
    expect(notify).toMatchObject({ queued: 1, oldestQueuedAt: RECENT });
  });

  it("counts failed jobs that used every attempt in the last 24 h only", async () => {
    const { db } = makeDatabase();
    const jobs = new CaptureJobModel(db);
    await Promise.all(
      [
        ["x", RECENT],
        ["y", OLD],
      ].map(async ([id, at]) => {
        await jobs.create({ id, kind: "capture", buildId: "b1", maxAttempts: 1 }, at);
        await db.update(db.tables.captureJobs, id, { attempt: 1 });
        await jobs.finishJob(id, "failed", at, "boom");
      }),
    );
    const [main] = await queueStats(db, NOW);
    expect(main?.exhausted24h).toBe(1);
    const { total, rows } = await exhaustedJobs(db, NOW, { limit: 10, offset: 0 });
    expect(total).toBe(1);
    expect(rows.map((r) => r.id)).toEqual(["x"]);
  });
});
