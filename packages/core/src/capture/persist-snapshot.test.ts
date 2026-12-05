import { describe, expect, it } from "vitest";
import {
  makeCaptureContext,
  renderedOf,
  seedContextBaseline,
  solidPng,
  storyEntry,
} from "../test-helpers/capture-context.ts";
import { persistSnapshot } from "./persist-snapshot.ts";

const RED = solidPng(4, 4, [255, 0, 0]);
const GREEN = solidPng(4, 4, [0, 255, 0]);

async function persist(options: { isDefault: boolean; color: Buffer; seed: boolean }) {
  const ctx = await makeCaptureContext({ isDefault: options.isDefault });
  if (options.seed) await seedContextBaseline(ctx);
  await persistSnapshot(ctx, renderedOf(storyEntry("a"), options.color));
  const snapshots = await ctx.db.list(ctx.db.tables.snapshots);
  const baselines = await ctx.db.list(ctx.db.tables.baselines);
  return { ctx, snapshot: snapshots[0], snapshots, baselines };
}

describe("persistSnapshot without a baseline", () => {
  it("auto-approves on the default branch and makes the capture the baseline", async () => {
    const { snapshot, baselines } = await persist({ isDefault: true, color: RED, seed: false });
    expect(snapshot?.["status"]).toBe("approved");
    expect(baselines).toHaveLength(1);
    expect(baselines[0]?.["snapshotId"]).toBe(snapshot?.["id"]);
  });

  it("queues a feature-branch capture for review as new, without a baseline", async () => {
    const { snapshot, baselines } = await persist({ isDefault: false, color: RED, seed: false });
    expect(snapshot?.["status"]).toBe("new");
    expect(baselines).toHaveLength(0);
  });
});

describe("persistSnapshot with a baseline", () => {
  it("is unchanged when the pixels match", async () => {
    const { snapshot } = await persist({ isDefault: false, color: RED, seed: true });
    expect(snapshot).toMatchObject({ status: "unchanged", baselineId: "bl1", diffPassed: true });
  });

  it("is changed on a feature branch when the pixels differ, leaving the baseline", async () => {
    const { snapshot, baselines } = await persist({ isDefault: false, color: GREEN, seed: true });
    expect(snapshot?.["status"]).toBe("changed");
    expect(snapshot?.["diffPath"]).toBeTruthy();
    expect(baselines[0]?.["snapshotId"]).toBe("snap1");
  });

  it("is approved on the default branch and moves the baseline", async () => {
    const { snapshot, baselines } = await persist({ isDefault: true, color: GREEN, seed: true });
    expect(snapshot?.["status"]).toBe("approved");
    expect(baselines[0]?.["snapshotId"]).toBe(snapshot?.["id"]);
  });

  it("uses the screenshot the orchestrator already stored", async () => {
    const ctx = await makeCaptureContext({ isDefault: false });
    await ctx.storage.write("/pre.png", RED);
    await persistSnapshot(ctx, {
      ...renderedOf(storyEntry("a"), Buffer.alloc(0)),
      storedPath: "/pre.png",
    });
    const [snapshot] = await ctx.db.list(ctx.db.tables.snapshots);
    expect(snapshot?.["screenshotPath"]).toBe("/pre.png");
  });
});
