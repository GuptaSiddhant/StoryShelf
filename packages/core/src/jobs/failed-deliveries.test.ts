import { describe, expect, it } from "vitest";
import { CaptureJobModel } from "../models/capture-job.ts";
import { DeliveryLogModel } from "../models/delivery-log.ts";
import { makeDatabase } from "../test-helpers/fake-database.ts";
import { failedDeliveries, failedDeliveryCount } from "./failed-deliveries.ts";

const NOW = new Date("2026-01-08T12:00:00.000Z");
const at = (hoursAgo: number): string =>
  new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString();

async function failedNotify(
  db: ReturnType<typeof makeDatabase>["db"],
  id: string,
  when: string,
  data: Record<string, unknown>,
): Promise<void> {
  const jobs = new CaptureJobModel(db);
  await jobs.create(
    { id, kind: "notify", buildId: "b1", maxAttempts: 2, payload: JSON.stringify({ data }) },
    when,
  );
  await db.update(db.tables.captureJobs, id, { attempt: 2 });
  await jobs.finishJob(id, "failed", when, "smtp down");
}

describe("failedDeliveries", () => {
  it("merges channel jobs and failed log rows, newest first, and skips link jobs", async () => {
    const { db } = makeDatabase();
    await failedNotify(db, "j-chan", at(5), { channelId: "c1" });
    await failedNotify(db, "j-link", at(1), { linkId: "l1" });
    const log = new DeliveryLogModel(db);
    const base = { projectId: "p1", targetKind: "webhook", targetId: "w1", event: "e" } as const;
    await log.record({
      ...base,
      outcome: "failed",
      httpStatus: 500,
      error: "boom",
      at: new Date(at(2)),
    });
    await log.record({ ...base, outcome: "delivered", httpStatus: 200, at: new Date(at(3)) });
    await log.record({ ...base, outcome: "failed", error: "old", at: new Date(at(24 * 9)) });

    const { total, rows } = await failedDeliveries(db, NOW, { limit: 10, offset: 0 });
    expect(total).toBe(2);
    expect(rows.map((row) => [row.kind, row.targetId, row.httpStatus])).toEqual([
      ["webhook", "w1", 500],
      ["channel", "c1", null],
    ]);
    expect(rows[1]?.attempts).toBe(2);
  });

  it("pages and counts the last 24 hours for the tile", async () => {
    const { db } = makeDatabase();
    await failedNotify(db, "j1", at(30), { channelId: "c1" });
    await failedNotify(db, "j2", at(2), { channelId: "c2" });
    const first = await failedDeliveries(db, NOW, { limit: 1, offset: 0 });
    const second = await failedDeliveries(db, NOW, { limit: 1, offset: 1 });
    expect([first.rows[0]?.targetId, second.rows[0]?.targetId]).toEqual(["c2", "c1"]);
    expect(await failedDeliveryCount(db, NOW)).toBe(1);
  });
});
