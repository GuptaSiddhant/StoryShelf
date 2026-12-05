import { DELIVERY_PAGE_SIZE, DeliveryLogModel } from "@storyshelf/core/models";
import { makeDatabase } from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import { loadDeliveryViews } from "./delivery-views.ts";

describe("loadDeliveryViews", () => {
  it("reads each target's last attempts, newest first, capped at one page", async () => {
    const { db } = makeDatabase();
    const log = new DeliveryLogModel(db);
    const base = { projectId: "p1", targetKind: "webhook", event: "build:approved" } as const;
    for (let minute = 0; minute < DELIVERY_PAGE_SIZE + 5; minute += 1) {
      // oxlint-disable-next-line no-await-in-loop -- ordered writes
      await log.record({
        ...base,
        targetId: "w1",
        outcome: minute % 2 === 0 ? "delivered" : "failed",
        httpStatus: minute % 2 === 0 ? 200 : 500,
        error: "HTTP 500: https://hooks.example.com/secret/path",
        at: new Date(Date.UTC(2026, 11, 1, 12, minute)),
      });
    }
    await log.record({ ...base, targetId: "w2", outcome: "delivered", httpStatus: 200 });
    await log.record({ ...base, targetKind: "git-link", targetId: "w1", outcome: "delivered" });

    const views = await loadDeliveryViews(db, "p1", "webhook", ["w1", "w2", "w3"]);

    expect(views.get("w1")).toHaveLength(DELIVERY_PAGE_SIZE);
    expect(views.get("w1")?.[0]?.at).toBe("2026-12-01T12:24:00.000Z");
    expect(views.get("w2")).toHaveLength(1);
    expect(views.get("w3")).toEqual([]);
    expect(JSON.stringify([...views.values()])).not.toContain("secret/path");
  });
});
