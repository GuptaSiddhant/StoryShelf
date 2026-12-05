import { describe, expect, it, vi } from "vitest";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { HttpError } from "../utils/http.ts";
import {
  DELIVERY_ERROR_MAX_LENGTH,
  DeliveryLogModel,
  redactDeliveryError,
  type DeliveryRecord,
} from "./delivery-log.ts";

const entry = (over: Partial<DeliveryRecord> = {}): DeliveryRecord => ({
  projectId: "p1",
  targetKind: "webhook",
  targetId: "w1",
  event: "build:approved",
  outcome: "delivered",
  httpStatus: 200,
  ...over,
});
const target = { projectId: "p1", targetKind: "webhook", targetId: "w1" } as const;
const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 1, 12, minute));

describe("redactDeliveryError", () => {
  it("keeps only the origin of a URL and drops secrets", () => {
    const text = redactDeliveryError(
      new Error(
        "POST https://hooks.example.com/services/T0/B0/SECRETPATH?token=abc failed: ghp_abcdef123",
      ),
    );
    expect(text).toContain("https://hooks.example.com");
    expect(text).not.toContain("SECRETPATH");
    expect(text).not.toContain("token=abc");
    expect(text).not.toContain("ghp_abcdef123");
  });

  it("collapses whitespace, caps the length and answers null for nothing", () => {
    expect(redactDeliveryError("a\n\n  b")).toBe("a b");
    expect(redactDeliveryError("x".repeat(2_000))).toHaveLength(DELIVERY_ERROR_MAX_LENGTH);
    expect(redactDeliveryError("   ")).toBeNull();
    expect(redactDeliveryError(null)).toBeNull();
  });
});

describe("DeliveryLogModel", () => {
  it("records a delivered send without an error and a failed one with a redacted error", async () => {
    const { db } = makeDatabase();
    const model = new DeliveryLogModel(db);
    const ok = await model.record(entry({ error: "ignored on success" }));
    const failed = await model.record(
      entry({
        outcome: "failed",
        httpStatus: 502,
        error: new HttpError(502, "bad gateway from https://x.example/secret/path"),
      }),
    );
    expect(ok.error).toBeNull();
    expect(failed.httpStatus).toBe(502);
    expect(failed.error).not.toContain("/secret/path");
  });

  it("answers a target's attempts newest first, paged", async () => {
    const { db } = makeDatabase();
    const model = new DeliveryLogModel(db);
    for (let minute = 0; minute < 5; minute += 1) {
      // oxlint-disable-next-line no-await-in-loop -- ordered writes
      await model.record(entry({ at: at(minute), event: `e${minute}` }));
    }
    await model.record(entry({ targetId: "other", at: at(9) }));
    await model.record(entry({ projectId: "p2", at: at(9) }));

    const first = await model.deliveriesFor(target, { limit: 2 });
    expect(first.rows.map((row) => row.event)).toEqual(["e4", "e3"]);
    expect(first.hasMore).toBe(true);
    const last = await model.deliveriesFor(target, { limit: 2, offset: 4 });
    expect(last.rows.map((row) => row.event)).toEqual(["e0"]);
    expect(last.hasMore).toBe(false);
  });

  it("orders attempts that ended in the same millisecond by when they were written", async () => {
    const { db } = makeDatabase();
    const model = new DeliveryLogModel(db);
    for (const event of ["first", "second", "third"]) {
      // oxlint-disable-next-line no-await-in-loop -- ordered writes
      await model.record(entry({ at: at(1), event, outcome: "failed", httpStatus: 500 }));
    }

    const { rows } = await model.deliveriesFor(target);
    expect(rows.map((row) => row.event)).toEqual(["third", "second", "first"]);
    const failed = await model.listFailed(at(0).toISOString(), { limit: 10, offset: 0 });
    expect(failed.map((row) => row.event)).toEqual(["third", "second", "first"]);
  });

  it("summarises a project's targets of one kind", async () => {
    const { db } = makeDatabase();
    const model = new DeliveryLogModel(db);
    await model.record(entry({ at: at(1) }));
    await model.record(entry({ at: at(2), outcome: "failed", httpStatus: 500, error: "boom" }));
    await model.record(entry({ targetId: "w2", at: at(3) }));
    await model.record(entry({ targetKind: "git-link", targetId: "l1", at: at(4) }));

    const summary = await model.summaryFor("p1", "webhook");
    expect([...summary.keys()].toSorted()).toEqual(["w1", "w2"]);
    expect(summary.get("w1")).toMatchObject({
      lastOutcome: "failed",
      lastHttpStatus: 500,
      delivered: 1,
      failed: 1,
    });
  });

  it("purges rows older than a cutoff", async () => {
    const { db } = makeDatabase();
    const model = new DeliveryLogModel(db);
    await model.record(entry({ at: at(1) }));
    await model.record(entry({ at: at(30) }));
    expect(await model.purgeBefore(at(10).toISOString())).toBe(1);
    expect((await model.deliveriesFor(target)).rows).toHaveLength(1);
  });

  it("never throws from recordQuietly", async () => {
    const { db } = makeDatabase();
    const model = new DeliveryLogModel(db);
    vi.spyOn(db, "insert").mockRejectedValueOnce(new Error("disk full"));
    const warn = vi.fn();
    await expect(
      model.recordQuietly(entry(), { warn } as unknown as Parameters<
        typeof model.recordQuietly
      >[1]),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });
});
