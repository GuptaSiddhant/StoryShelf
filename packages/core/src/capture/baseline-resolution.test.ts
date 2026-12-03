import { describe, expect, it, vi } from "vitest";
import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import { BaselineModel } from "../models/baseline.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import {
  CONTEXT_VIEWPORT,
  makeCaptureContext,
  renderedOf,
  seedContextBaseline,
  solidPng,
  storyEntry,
} from "../test-helpers/capture-context.ts";
import {
  bootstrapAccepts,
  freshBrowsersOf,
  resolveBaseline,
  withBaselineMap,
  withFreshBrowsers,
} from "./baseline-resolution.ts";

const shot = solidPng(2, 2, [0, 0, 0]);

async function seedSnapshot(
  ctx: Awaited<ReturnType<typeof makeCaptureContext>>,
  browser: string,
  status: "approved" | "unchanged" | "new",
): Promise<void> {
  await new SnapshotModel(ctx.db, ctx.tables).create(ctx.project.id, ctx.build.id, {
    browser,
    storyId: "a",
    storyName: "a",
    storyTitle: "T",
    storyImportPath: "",
    viewportName: CONTEXT_VIEWPORT.name,
    viewportWidth: 320,
    viewportHeight: 480,
    screenshotPath: "/s.png",
    baselineVersion: "none",
    status,
  } as never);
}

describe("freshBrowsersOf", () => {
  it("lists secondary engines that have no baseline yet", async () => {
    const ctx = await makeCaptureContext();
    const withBrowsers = { ...ctx, browsers: ["chromium", "firefox", "webkit"] };
    await ctx.db.insert(ctx.db.tables.baselines, {
      id: "bl-fx",
      projectId: ctx.project.id,
      storyId: "a",
      viewportName: "mobile",
      branch: "main",
      browser: "firefox",
      snapshotId: "s",
      screenshotPath: "/x.png",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    } as never);
    expect([...(await freshBrowsersOf(withBrowsers))]).toEqual(["webkit"]);
  });

  it("is empty for a single-engine run", async () => {
    expect((await freshBrowsersOf(await makeCaptureContext())).size).toBe(0);
  });
});

describe("withFreshBrowsers / withBaselineMap", () => {
  it("keeps a context that already carries them", async () => {
    const ctx = await makeCaptureContext();
    const fixed = { ...ctx, freshBrowsers: new Set(["firefox"]) };
    expect(await withFreshBrowsers(fixed)).toBe(fixed);
    const loaded = await withBaselineMap(ctx);
    expect(loaded.baselineMap).toBeDefined();
    expect(await withBaselineMap(loaded)).toBe(loaded);
  });

  it("loads the pass's baselines in one query", async () => {
    const ctx = await makeCaptureContext();
    await seedContextBaseline(ctx);
    const loadFor = vi.spyOn(BaselineModel.prototype, "loadFor");
    const loaded = await withBaselineMap(ctx);
    expect(loadFor).toHaveBeenCalledTimes(1);
    expect(loaded.baselineMap?.get("a", "mobile", "chromium")?.id).toBe("bl1");
    loadFor.mockRestore();
  });
});

describe("resolveBaseline", () => {
  it("resolves from the database when no map was loaded", async () => {
    const ctx = await makeCaptureContext();
    await seedContextBaseline(ctx);
    expect((await resolveBaseline(ctx, "a", "mobile", "chromium"))?.id).toBe("bl1");
    expect(await resolveBaseline(ctx, "missing", "mobile", "chromium")).toBeNull();
  });

  it("reads from the loaded map without querying", async () => {
    const ctx = await withBaselineMap(await makeCaptureContext());
    const resolve = vi.spyOn(BaselineModel.prototype, "resolve");
    expect(await resolveBaseline(ctx, "a", "mobile", "chromium")).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
    resolve.mockRestore();
  });
});

describe("bootstrapAccepts", () => {
  const firefox: RenderedSnapshot = { ...renderedOf(storyEntry("a"), shot), browser: "firefox" };

  it("is false for an engine that already has baselines", async () => {
    const ctx = await makeCaptureContext();
    expect(await bootstrapAccepts({ ...ctx, freshBrowsers: new Set() }, firefox)).toBe(false);
  });

  it("accepts when the primary engine's snapshot of it is clean", async () => {
    const ctx = await makeCaptureContext({ isDefault: false });
    await seedSnapshot(ctx, "chromium", "approved");
    const fresh = { ...ctx, freshBrowsers: new Set(["firefox"]) };
    expect(await bootstrapAccepts(fresh, firefox)).toBe(true);
  });

  it("sends it to review when the primary engine's snapshot is new", async () => {
    const ctx = await makeCaptureContext({ isDefault: false });
    await seedSnapshot(ctx, "chromium", "new");
    const fresh = { ...ctx, freshBrowsers: new Set(["firefox"]) };
    expect(await bootstrapAccepts(fresh, firefox)).toBe(false);
  });
});
