/**
 * `CaptureJobModel.renew` on a real `node:sqlite` adapter, whose `update` resolves no row (not
 * `null`) when the attempt row is gone: renewal must still answer `null`, so a lost lease is seen.
 */
import { createShelfLogger } from "@storyshelf/core/logger";
import { CaptureJobModel } from "@storyshelf/core/models";
import { describe, expect, it } from "vitest";
import { createSqliteDatabase } from "./index.ts";

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-01T00:00:01.000Z";
const T2 = "2026-01-01T00:00:02.000Z";

async function freshJobs(): Promise<CaptureJobModel> {
  const db = createSqliteDatabase(":memory:");
  await db.lifecycle?.setup({ config: {}, logger: createShelfLogger({ level: "silent" }) });
  return new CaptureJobModel(db);
}

describe("CaptureJobModel.renew on node:sqlite", () => {
  it("extends a running attempt's lease", async () => {
    const jobs = await freshJobs();
    const job = await jobs.create({ id: "j1", kind: "capture", buildId: "b1", maxAttempts: 3 }, T0);
    await jobs.claim({ job, attempt: 1, owner: "a", leaseUntil: T1 }, T0);
    await jobs.markRunning("j1", 1, T0);
    expect((await jobs.renew("j1:1", T2, T1))?.visibleAt).toBe(T2);
  });

  it("answers null for an attempt with no row", async () => {
    const jobs = await freshJobs();
    await jobs.create({ id: "j1", kind: "capture", buildId: "b1", maxAttempts: 3 }, T0);
    expect(await jobs.renew("j1:1", T2, T1)).toBeNull();
    expect(await jobs.renew("gone:1", T2, T1)).toBeNull();
  });
});
