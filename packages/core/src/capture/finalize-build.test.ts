import { afterEach, describe, expect, it, vi } from "vitest";
import { BaselineModel } from "../models/baseline.ts";
import { BuildModel } from "../models/build.ts";
import { makeCaptureContext, seedContextBaseline } from "../test-helpers/capture-context.ts";
import { finalBuildStatus, finalizeBuild } from "./finalize-build.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("finalBuildStatus", () => {
  it.each([
    [true, 1, true, 0, "failed"],
    [false, 1, true, 0, "failed"],
    [true, 0, true, 3, "approved"],
    [true, 0, false, 0, "approved"],
    [false, 0, true, 0, "approved"],
    [false, 0, true, 2, "reviewing"],
    [false, 0, false, 0, "reviewing"],
  ] as const)(
    "isDefault=%s failed=%s captures=%s changed=%s -> %s",
    (isDefault, failed, hasCaptures, changedCount, expected) => {
      expect(finalBuildStatus(isDefault, failed, hasCaptures, { changedCount })).toBe(expected);
    },
  );
});

async function statusAfter(options: { isDefault: boolean; failed?: string[] }) {
  const ctx = await makeCaptureContext({ isDefault: options.isDefault });
  await finalizeBuild(ctx, new Set(["a"]), new Set(options.failed ?? []));
  return (await new BuildModel(ctx.db, ctx.tables).get(ctx.build.id))?.status;
}

describe("finalizeBuild", () => {
  it("approves a default-branch build and fails one with a failed story", async () => {
    expect(await statusAfter({ isDefault: true })).toBe("approved");
    expect(await statusAfter({ isDefault: true, failed: ["a"] })).toBe("failed");
  });

  it("leaves a feature-branch build with nothing changed approved only when it captured", async () => {
    expect(await statusAfter({ isDefault: false })).toBe("approved");
  });

  it("does not touch a cancelled build", async () => {
    const ctx = await makeCaptureContext();
    const builds = new BuildModel(ctx.db, ctx.tables);
    await builds.setStatus(ctx.build.id, "cancelled");
    const updateCounts = vi.spyOn(BuildModel.prototype, "updateCounts");
    const removeOrphans = vi.spyOn(BaselineModel.prototype, "removeOrphans");
    await finalizeBuild(ctx, new Set(["a"]), new Set());
    expect(updateCounts).not.toHaveBeenCalled();
    expect(removeOrphans).not.toHaveBeenCalled();
    expect((await builds.get(ctx.build.id))?.status).toBe("cancelled");
  });

  it("drops baselines of vanished stories only for a default-branch build that captured", async () => {
    const ctx = await makeCaptureContext();
    await seedContextBaseline(ctx, { id: "gone", storyId: "gone" });
    await finalizeBuild(ctx, new Set(["a"]), new Set());
    expect(await ctx.db.list(ctx.db.tables.baselines)).toHaveLength(0);

    const empty = await makeCaptureContext();
    await seedContextBaseline(empty, { id: "keep", storyId: "keep" });
    await finalizeBuild(empty, new Set(), new Set());
    expect(await empty.db.list(empty.db.tables.baselines)).toHaveLength(1);

    const feature = await makeCaptureContext({ isDefault: false });
    await seedContextBaseline(feature, { id: "keep2", storyId: "keep2" });
    await finalizeBuild(feature, new Set(["a"]), new Set());
    expect(await feature.db.list(feature.db.tables.baselines)).toHaveLength(1);
  });

  it("logs flaky and a11y failures as non-blocking only when nothing blocking failed", async () => {
    const ctx = await makeCaptureContext();
    const logger = { warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
    const withLogger = { ...ctx, logger: logger as never };
    await finalizeBuild(withLogger, new Set(["a"]), new Set(), new Set(["f"]), new Set(["x"]));
    expect(logger.warn).toHaveBeenCalledWith(
      { flakyStoryIds: ["f"] },
      "flaky stories failed (non-blocking)",
    );
    expect(logger.info).toHaveBeenCalledWith(
      { a11yStoryIds: ["x"] },
      "a11y violations found (non-blocking)",
    );

    logger.warn.mockClear();
    logger.info.mockClear();
    await finalizeBuild(withLogger, new Set(["a"]), new Set(["a"]), new Set(["f"]), new Set(["x"]));
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
