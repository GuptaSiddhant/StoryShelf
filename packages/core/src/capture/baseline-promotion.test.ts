import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferenceGenerationConflict } from "../adapters/database.ts";
import { BaselineWriteConflict } from "../models/baseline-conflict.ts";
import { BaselinePromotionRefused } from "../models/baseline-promotion-refused.ts";
import { BaselineModel } from "../models/baseline.ts";
import type { Baseline } from "../schema/baseline.ts";
import type { Snapshot } from "../schema/snapshot.ts";
import {
  CONTEXT_VIEWPORT,
  makeCaptureContext,
  renderedOf,
  seedContextBaseline,
  solidPng,
  storyEntry,
} from "../test-helpers/capture-context.ts";
import {
  backfillBaselineFingerprint,
  promoteBaseline,
  refreshDefaultBaseline,
  relinkOwnBaseline,
  upsertDefaultBaseline,
} from "./baseline-promotion.ts";
import { fingerprintOf } from "./capture-fingerprint.ts";

const capture = renderedOf(storyEntry("a"), solidPng(2, 2, [0, 0, 0]));
const now = fingerprintOf(capture, CONTEXT_VIEWPORT);

afterEach(() => {
  vi.restoreAllMocks();
});

async function contextWithSource() {
  const ctx = await makeCaptureContext();
  await ctx.storage.write("/shot.png", solidPng(4, 4, [0, 255, 0]));
  return ctx;
}

describe("promoteBaseline", () => {
  it("fences the write on the build and its capture generation", async () => {
    const ctx = await contextWithSource();
    const upsert = vi.spyOn(BaselineModel.prototype, "upsert").mockResolvedValue({} as Baseline);
    await promoteBaseline(ctx, {
      snapshotId: "s1",
      capture,
      screenshot: "/shot.png",
      now,
      options: { mode: null, browser: "chromium" },
    });
    const options = upsert.mock.calls[0]?.[7];
    expect(options?.capturingBuild).toEqual({ id: "b1", generation: 0 });
    expect(options?.fingerprint).toBe(now.json);
  });

  it("moves no baseline for a cancelled or superseded build, and does not fail", async () => {
    const ctx = await contextWithSource();
    vi.spyOn(BaselineModel.prototype, "upsert").mockRejectedValue(
      new BaselinePromotionRefused("cancelled"),
    );
    const info = vi.fn();
    await promoteBaseline(
      { ...ctx, logger: { info } as never },
      {
        snapshotId: "s1",
        capture,
        screenshot: "/shot.png",
        now,
        options: { mode: null, browser: "chromium" },
      },
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ buildId: "b1", storyId: "a" }),
      "baseline not promoted: the build was cancelled or retried",
    );
  });

  it("rethrows every other failure", async () => {
    const ctx = await contextWithSource();
    vi.spyOn(BaselineModel.prototype, "upsert").mockRejectedValue(new Error("disk"));
    await expect(upsertDefaultBaseline(ctx, "s1", capture, "/shot.png", now)).rejects.toThrow(
      "disk",
    );
  });

  it("writes the baseline for real on the default branch", async () => {
    const ctx = await contextWithSource();
    await upsertDefaultBaseline(ctx, "s1", capture, "/shot.png", now);
    const rows = await ctx.db.list(ctx.db.tables.baselines);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ storyId: "a", branch: "main", snapshotId: "s1" });
  });
});

describe("backfillBaselineFingerprint", () => {
  it("skips a concurrent write instead of failing", async () => {
    const ctx = await makeCaptureContext();
    const debug = vi.fn();
    const baseline = { id: "bl1" } as Baseline;
    const logged = { ...ctx, logger: { debug } as never };
    const backfill = vi.spyOn(BaselineModel.prototype, "backfillFingerprint");
    backfill.mockRejectedValueOnce(new BaselineWriteConflict("x"));
    backfill.mockRejectedValueOnce(new ReferenceGenerationConflict("y"));
    await backfillBaselineFingerprint(logged, baseline, now);
    await backfillBaselineFingerprint(logged, baseline, now);
    expect(debug).toHaveBeenCalledTimes(2);
  });

  it("rethrows anything else", async () => {
    const ctx = await makeCaptureContext();
    vi.spyOn(BaselineModel.prototype, "backfillFingerprint").mockRejectedValue(new Error("db"));
    await expect(backfillBaselineFingerprint(ctx, { id: "bl1" } as Baseline, now)).rejects.toThrow(
      "db",
    );
  });
});

describe("relinkOwnBaseline", () => {
  const snapshot = { id: "s2", screenshotPath: "/shot.png" } as Snapshot;

  async function relink(own: Partial<Baseline>): Promise<{ before: Baseline; after: unknown }> {
    const ctx = await makeCaptureContext();
    await seedContextBaseline(ctx);
    const before = (await ctx.db.update(ctx.db.tables.baselines, "bl1", {
      sourceBuildId: "b1",
      snapshotId: "s1",
      screenshotPath: "/shot.png",
      ...own,
    })) as unknown as Baseline;
    await relinkOwnBaseline(ctx, before, snapshot);
    return { before, after: await ctx.db.get(ctx.db.tables.baselines, "bl1") };
  }

  it("names the new snapshot and changes nothing else, the version included", async () => {
    const { before, after } = await relink({});
    expect(after).toEqual({ ...before, snapshotId: "s2" });
  });

  it.each([
    ["another build's baseline", { sourceBuildId: "b0" }],
    ["another image", { screenshotPath: "/older.png" }],
  ])("leaves %s alone", async (_label, own) => {
    const { before, after } = await relink(own);
    expect(after).toEqual(before);
  });
});

async function refresh(options: { passed: boolean; baseline: Partial<Baseline> }) {
  const ctx = await contextWithSource();
  await seedContextBaseline(ctx);
  const upsert = vi.spyOn(BaselineModel.prototype, "upsert").mockResolvedValue({} as Baseline);
  const backfill = vi
    .spyOn(BaselineModel.prototype, "backfillFingerprint")
    .mockResolvedValue(undefined as never);
  await refreshDefaultBaseline(ctx, {
    snapshotId: "s1",
    capture,
    screenshot: "/shot.png",
    baseline: { id: "bl1", ...options.baseline } as Baseline,
    target: now,
    passed: options.passed,
  });
  return { upsert, backfill };
}

describe("refreshDefaultBaseline", () => {
  it("moves the baseline to the new screenshot when the diff failed", async () => {
    const { upsert, backfill } = await refresh({ passed: false, baseline: {} });
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(backfill).not.toHaveBeenCalled();
  });

  it("backfills a missing fingerprint when the diff passed", async () => {
    const { upsert, backfill } = await refresh({ passed: true, baseline: { fingerprint: null } });
    expect(backfill).toHaveBeenCalledTimes(1);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("leaves a baseline whose fingerprint already matches", async () => {
    const { upsert, backfill } = await refresh({
      passed: true,
      baseline: { fingerprint: now.json, infraHash: now.infraHash },
    });
    expect(backfill).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
});
