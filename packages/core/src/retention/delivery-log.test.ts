import { describe, expect, it } from "vitest";
import { DeliveryLogModel } from "../models/delivery-log.ts";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { purgeDeliveryLog } from "./delivery-log.ts";

describe("purgeDeliveryLog", () => {
  it("deletes rows older than 30 days and keeps newer ones", async () => {
    const { db } = makeDatabase();
    const model = new DeliveryLogModel(db);
    const now = new Date("2026-12-05T00:00:00.000Z");
    const row = { projectId: "p1", targetKind: "webhook", targetId: "w1", event: "e" } as const;
    await model.record({ ...row, outcome: "delivered", at: new Date("2026-10-01T00:00:00.000Z") });
    await model.record({ ...row, outcome: "delivered", at: new Date("2026-12-01T00:00:00.000Z") });
    expect(await purgeDeliveryLog(db, now)).toBe(1);
    expect(await purgeDeliveryLog(db, now)).toBe(0);
    expect(
      (await model.deliveriesFor({ projectId: "p1", targetKind: "webhook", targetId: "w1" })).rows,
    ).toHaveLength(1);
  });
});
