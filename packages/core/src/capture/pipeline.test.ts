import { PNG } from "pngjs";
import { describe, expect, it, vi } from "vitest";
import type { CaptureTarget, RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { StoryEntry, Viewport } from "../adapters/story-source.ts";
import { BaselineModel } from "../models/baseline.ts";
import { BuildModel } from "../models/build.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import type { Baseline } from "../schema/baseline.ts";
import type { Build } from "../schema/build.ts";
import type { Project } from "../schema/project.ts";
import { makeDatabase, makeStorage } from "../test-helpers/fake-adapters.ts";
import { pngImageEngine } from "../test-helpers/png-image-engine.ts";
import { BUILD_ROW_DEFAULTS, PROJECT_ROW_DEFAULTS } from "../test-helpers/row-defaults.ts";
import { diffPath } from "../utils/paths.ts";
import { parseComparisonReference } from "./comparison-reference.ts";
import { finalizeBuild, persistCapture, persistRendered, type CaptureContext } from "./pipeline.ts";

const DEFAULT_VIEWPORT: Viewport = { name: "mobile", width: 320, height: 480 };

const mockProject: Project = {
  ...PROJECT_ROW_DEFAULTS,
  id: "p1",
  name: "Fixture",
  slug: "fixture",
  gitRepository: null,
  gitDefaultBranch: "main",
  pixelThreshold: 0.1,
  maxDiffRatio: 0.01,
  publicBranchRegex: null,
  executePlay: false,
  playTimeoutMs: 10_000,
  storybookMeta: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const mockBuild: Build = {
  ...BUILD_ROW_DEFAULTS,
  id: "b1",
  projectId: "p1",
  gitSha: "sha-1",
  gitBranch: "main",
  isDefault: true,
  authorEmail: null,
  authorName: null,
  message: null,
  public: false,
  status: "capturing",
  captureGeneration: 0,
  snapshotCount: 0,
  changedCount: 0,
  approvedCount: 0,
  rejectedCount: 0,
  inheritedCount: 0,
  affectedOnly: true,
  baselineSha: null,
  changedFiles: null,
  affectedImportPaths: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function storyOf(id: string): StoryEntry {
  return {
    id,
    title: "Components/Button",
    name: id,
    type: "story",
  };
}

function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const [red, green, blue] = rgb;
  const image = new PNG({ width, height });
  for (let index = 0; index < image.data.length; index += 4) {
    image.data[index] = red;
    image.data[index + 1] = green;
    image.data[index + 2] = blue;
    image.data[index + 3] = 255;
  }
  return PNG.sync.write(image);
}

function captureFor(story: StoryEntry, screenshot: Buffer): RenderedSnapshot {
  return { story, viewportName: DEFAULT_VIEWPORT.name, screenshot };
}

function captureOn(browser: CaptureTarget, shot: Buffer): RenderedSnapshot {
  return { ...captureFor(storyOf("a"), shot), browser };
}

async function makeContext(options: {
  captures: RenderedSnapshot[];
  isDefault?: boolean;
}): Promise<{ ctx: CaptureContext; objects: Map<string, Buffer> }> {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  const build: Build = { ...mockBuild, isDefault: options.isDefault ?? true };
  await db.insert(db.tables.builds, build);
  const ctx: CaptureContext = {
    db,
    tables: {
      builds: db.tables.builds,
      buildLabels: db.tables.buildLabels,
      snapshots: db.tables.snapshots,
      baselines: db.tables.baselines,
    },
    storage,
    images: pngImageEngine(),
    project: mockProject,
    build,
    viewports: [DEFAULT_VIEWPORT],
    captures: options.captures,
  };
  return { ctx, objects };
}

async function seedBaseline(ctx: CaptureContext): Promise<void> {
  const path = "/baselines/bl1.png";
  await ctx.db.insert(ctx.db.tables.baselines, {
    id: "bl1",
    projectId: ctx.project.id,
    storyId: "a",
    viewportName: DEFAULT_VIEWPORT.name,
    branch: ctx.build.gitBranch,
    snapshotId: "snap1",
    screenshotPath: path,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await ctx.storage.write(path, png(4, 4, [255, 0, 0]));
}

async function writesOf(options: { same: boolean; isDefault: boolean; seed: boolean }) {
  const color: [number, number, number] = options.same ? [255, 0, 0] : [0, 255, 0];
  const { ctx } = await makeContext({
    captures: [captureFor(storyOf("a"), png(4, 4, color))],
    isDefault: options.isDefault,
  });
  if (options.seed) {
    await seedBaseline(ctx);
  }
  const insert = vi.spyOn(ctx.db, "insert");
  const update = vi.spyOn(ctx.db, "update");
  await persistRendered(ctx);
  const table = ctx.db.tables.snapshots;
  return {
    ctx,
    inserts: insert.mock.calls.filter(([t]) => t === table).length,
    updates: update.mock.calls.filter(([t]) => t === table).length,
    row: (await ctx.db.list(table))[0],
  };
}

describe("persistCapture", () => {
  describe("multiple browsers", () => {
    const RED = png(4, 4, [255, 0, 0]);
    const GREEN = png(4, 4, [0, 255, 0]);

    it("keeps one baseline per engine, each stored by content", async () => {
      const { ctx, objects } = await makeContext({
        captures: [captureOn("chromium", RED), captureOn("firefox", GREEN)],
      });
      await persistCapture({ ...ctx, browsers: ["chromium", "firefox"] });

      const rows = await ctx.db.list(ctx.db.tables.snapshots);
      expect(rows.map((row) => row["browser"])).toEqual(
        expect.arrayContaining(["chromium", "firefox"]),
      );
      expect(rows).toHaveLength(2);
      const baselines = await ctx.db.list(ctx.db.tables.baselines);
      expect(baselines.map((row) => row["browser"])).toEqual(
        expect.arrayContaining(["chromium", "firefox"]),
      );
      expect(baselines).toHaveLength(2);
      // Each engine's baseline points at its own screenshot, stored by content.
      const paths = baselines.map((row) => row["screenshotPath"]);
      expect(new Set(paths).size).toBe(2);
      for (const path of paths) {
        expect(path).toMatch(/^p1\/content\/[0-9a-f]{64}\.png$/u);
        expect(objects.has(path)).toBe(true);
      }
    });

    it("keeps a remote target apart from a local render of the same engine (ADR 0007)", async () => {
      const { ctx } = await makeContext({
        captures: [captureOn("chromium", RED), captureOn("chromium@grid", GREEN)],
        isDefault: false,
      });
      await ctx.db.insert(ctx.db.tables.baselines, {
        id: "local",
        projectId: "p1",
        storyId: "a",
        viewportName: "mobile",
        browser: "chromium",
        branch: "main",
        screenshotPath: "/b/local.png",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
      await ctx.storage.write("/b/local.png", RED);

      await persistCapture({ ...ctx, browsers: ["chromium", "chromium@grid"] });

      const rows = await ctx.db.list(ctx.db.tables.snapshots);
      const status = Object.fromEntries(rows.map((row) => [row["browser"], row["status"]]));
      // The grid render differs from the local baseline but is never compared with it: its own
      // first capture bootstraps from the clean local one.
      expect(status).toEqual({ chromium: "unchanged", "chromium@grid": "approved" });
      const baselines = await ctx.db.list(ctx.db.tables.baselines);
      expect(baselines.map((row) => row["browser"])).toEqual(
        expect.arrayContaining(["chromium", "chromium@grid"]),
      );
    });

    it("diffs each engine only against its own baseline", async () => {
      const { ctx } = await makeContext({
        captures: [captureOn("chromium", RED), captureOn("firefox", GREEN)],
        isDefault: false,
      });
      await ctx.db.insert(ctx.db.tables.baselines, {
        id: "c1",
        projectId: "p1",
        storyId: "a",
        viewportName: "mobile",
        browser: "chromium",
        branch: "main",
        screenshotPath: "/b/chromium.png",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
      await ctx.storage.write("/b/chromium.png", RED);

      await persistCapture({ ...ctx, browsers: ["chromium", "firefox"] });

      const rows = await ctx.db.list(ctx.db.tables.snapshots);
      const status = Object.fromEntries(rows.map((row) => [row["browser"], row["status"]]));
      // chromium matches its baseline; firefox has none, and is not fresh-bootstrapped
      // because chromium already has baselines but firefox has none -> bootstrap applies.
      expect(status.chromium).toBe("unchanged");
      expect(status.firefox).toBe("approved");
    });

    it("bootstraps a newly enabled engine only where the primary is clean", async () => {
      const { ctx } = await makeContext({
        captures: [
          captureOn("chromium", RED),
          captureOn("firefox", GREEN),
          { ...captureFor(storyOf("b"), RED), browser: "chromium" },
          { ...captureFor(storyOf("b"), GREEN), browser: "firefox" },
        ],
        isDefault: false,
      });
      // story a: primary unchanged (baseline matches); story b: primary changed.
      await ctx.db.insert(ctx.db.tables.baselines, {
        id: "ca",
        projectId: "p1",
        storyId: "a",
        viewportName: "mobile",
        browser: "chromium",
        branch: "main",
        screenshotPath: "/b/a.png",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
      await ctx.storage.write("/b/a.png", RED);
      await ctx.db.insert(ctx.db.tables.baselines, {
        id: "cb",
        projectId: "p1",
        storyId: "b",
        viewportName: "mobile",
        browser: "chromium",
        branch: "main",
        screenshotPath: "/b/b.png",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
      await ctx.storage.write("/b/b.png", GREEN);

      await persistCapture({ ...ctx, browsers: ["chromium", "firefox"] });

      const rows = await ctx.db.list(ctx.db.tables.snapshots);
      const firefox = Object.fromEntries(
        rows
          .filter((row) => row["browser"] === "firefox")
          .map((row) => [row["storyId"], row["status"]]),
      );
      expect(firefox).toEqual({ a: "approved", b: "new" });
    });

    it("does not bootstrap once the engine already has baselines", async () => {
      const { ctx } = await makeContext({
        captures: [captureOn("chromium", RED), captureOn("firefox", GREEN)],
        isDefault: false,
      });
      await ctx.db.insert(ctx.db.tables.baselines, {
        id: "f0",
        projectId: "p1",
        storyId: "other",
        viewportName: "mobile",
        browser: "firefox",
        branch: "main",
        screenshotPath: "/b/other.png",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });

      await persistCapture({ ...ctx, browsers: ["chromium", "firefox"] });

      const rows = await ctx.db.list(ctx.db.tables.snapshots);
      const firefox = rows.find((row) => row["browser"] === "firefox");
      expect(firefox?.["status"]).toBe("new");
    });
  });

  it("persists a mode's globals on the snapshot and its default-branch baseline", async () => {
    const dark: Viewport = { name: "dark", width: 320, height: 480, globals: { theme: "dark" } };
    const { ctx } = await makeContext({
      captures: [
        {
          story: storyOf("a"),
          viewportName: "dark",
          viewport: dark,
          screenshot: png(4, 4, [0, 0, 0]),
        },
        captureFor(storyOf("a"), png(4, 4, [255, 255, 255])),
      ],
    });

    await persistCapture(ctx, new Set());

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    const byViewport = Object.fromEntries(rows.map((row) => [row["viewportName"], row["mode"]]));
    expect(byViewport).toEqual({ dark: '{"theme":"dark"}', mobile: null });
    const baselines = await ctx.db.list(ctx.db.tables.baselines);
    expect(
      Object.fromEntries(baselines.map((baseline) => [baseline["viewportName"], baseline["mode"]])),
    ).toEqual({ dark: '{"theme":"dark"}', mobile: null });
  });

  it("stores the story's design url on new and diffed snapshots", async () => {
    const figma = "https://www.figma.com/design/KEY/Kit?node-id=1-2";
    const story: StoryEntry = { ...storyOf("a"), importPath: "./A.stories.tsx", designUrl: figma };
    const { ctx } = await makeContext({
      captures: [
        captureFor(story, png(4, 4, [0, 255, 0])),
        captureFor(storyOf("b"), png(4, 4, [0, 255, 0])),
      ],
    });
    await seedBaseline(ctx);

    await persistCapture(ctx);

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.find((row) => row["storyName"] === "a")?.["designUrl"]).toBe(figma);
    expect(rows.find((row) => row["storyName"] === "b")?.["designUrl"]).toBeNull();
  });

  it("stores a capture's axe violations on its snapshot without changing the build status", async () => {
    const violations = ["image-alt (critical): Images must have alternative text [img] 1 node(s)"];
    const { ctx } = await makeContext({
      captures: [
        { ...captureFor(storyOf("a"), png(4, 4, [0, 255, 0])), a11y: violations },
        captureFor(storyOf("b"), png(4, 4, [0, 255, 0])),
      ],
    });

    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const lines: [string, string][] = [];
    const logged = {
      ...ctx,
      logger: logger as unknown as CaptureContext["logger"],
      recordLog: async (level: string, message: string): Promise<void> => {
        lines.push([level, message]);
        await Promise.resolve();
      },
    } as CaptureContext;

    await persistCapture(logged, new Set(), new Set(), new Set(["a"]));

    // Informational (AGENTS.md): the server logger gets `info`, never `warn`; the attempt log keeps
    // `warn` because the triage insight reads warn/error lines as evidence.
    expect(logger.info).toHaveBeenCalledWith(
      { storyId: "a" },
      "a11y violations found (non-blocking)",
    );
    expect(logger.warn).not.toHaveBeenCalled();
    expect(lines).toContainEqual(["warn", "a11y violations found (non-blocking)"]);

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.find((row) => row["storyName"] === "a")?.["a11yViolations"]).toBe(
      JSON.stringify(violations),
    );
    expect(rows.find((row) => row["storyName"] === "b")?.["a11yViolations"]).toBeNull();
    const builds = await ctx.db.list(ctx.db.tables.builds);
    expect(builds[0]?.["status"]).not.toBe("failed");
  });

  it("persists the captured stories and fails the build when a story failed to render", async () => {
    const { ctx } = await makeContext({
      captures: [captureFor(storyOf("b"), png(4, 4, [0, 255, 0]))],
    });

    await persistCapture(ctx, new Set(["a"]));

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.map((row) => row["storyName"])).toEqual(["b"]);
    expect(rows.map((row) => row["status"])).toEqual(["approved"]);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("failed");
  });

  it("fails the build when every story failed to render", async () => {
    const { ctx } = await makeContext({ captures: [] });

    await persistCapture(ctx, new Set(["a", "b"]));

    expect(await ctx.db.list(ctx.db.tables.snapshots)).toEqual([]);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("failed");
  });

  it("approves a build whose captures all persist without diffs", async () => {
    const { ctx } = await makeContext({
      captures: [
        captureFor(storyOf("a"), png(4, 4, [0, 255, 0])),
        captureFor(storyOf("b"), png(4, 4, [0, 255, 0])),
      ],
    });

    await persistCapture(ctx);

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.map((row) => row["storyName"])).toEqual(["a", "b"]);
    expect(rows.map((row) => row["status"])).toEqual(["approved", "approved"]);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("approved");
  });

  it("fails the diff without writing an overlay when only the size changed", async () => {
    const { ctx } = await makeContext({
      captures: [captureFor(storyOf("a"), png(4, 3, [0, 255, 0]))],
      isDefault: false,
    });
    await seedBaseline(ctx);

    await persistCapture(ctx);

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.map((row) => row["status"])).toEqual(["changed"]);
    expect(rows.map((row) => row["diffPath"])).toEqual([null]);
    const expectedDiff = diffPath(ctx.project.id, ctx.build.id, "a", DEFAULT_VIEWPORT.name);
    await expect(ctx.storage.exists(expectedDiff)).resolves.toBe(false);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("reviewing");
  });

  it("auto-approves changed snapshots on the default branch and re-baselines", async () => {
    const { ctx } = await makeContext({
      captures: [captureFor(storyOf("a"), png(4, 4, [0, 255, 0]))],
    });
    await seedBaseline(ctx);

    await persistCapture(ctx);

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.map((row) => row["status"])).toEqual(["approved"]);
    expect(rows.map((row) => row["diffPassed"])).toEqual([false]);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("approved");
    const baselines = await ctx.db.list(ctx.db.tables.baselines);
    expect(baselines).toHaveLength(1);
    expect(baselines[0]?.["snapshotId"]).toBe(rows[0]?.["id"]);
  });

  it("keeps changed snapshots in review on a feature branch", async () => {
    const { ctx } = await makeContext({
      captures: [captureFor(storyOf("a"), png(4, 4, [0, 255, 0]))],
      isDefault: false,
    });
    await seedBaseline(ctx);

    await persistCapture(ctx);

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.map((row) => row["status"])).toEqual(["changed"]);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("reviewing");
    const baselines = await ctx.db.list(ctx.db.tables.baselines);
    expect(baselines[0]?.["snapshotId"]).toBe("snap1");
  });

  it("relaxes the pixel threshold for a story with a diffThreshold override", async () => {
    const relaxed: StoryEntry = { ...storyOf("a"), parameters: { diffThreshold: 1 } };
    const { ctx } = await makeContext({
      captures: [captureFor(relaxed, png(4, 4, [0, 255, 0]))],
      isDefault: false,
    });
    await seedBaseline(ctx);

    await persistCapture(ctx);

    const [row] = await ctx.db.list(ctx.db.tables.snapshots);
    expect(row?.["status"]).toBe("unchanged");
    expect(row?.["diffPassed"]).toBe(true);
  });

  it("applies diffThreshold to its own snapshot only", async () => {
    const relaxed: StoryEntry = { ...storyOf("a"), parameters: { diffThreshold: 1 } };
    const { ctx } = await makeContext({
      captures: [
        captureFor(relaxed, png(4, 4, [0, 255, 0])),
        captureFor(storyOf("c"), png(4, 4, [0, 255, 0])),
      ],
      isDefault: false,
    });
    await seedBaseline(ctx);
    await ctx.db.insert(ctx.db.tables.baselines, {
      id: "bl2",
      projectId: ctx.project.id,
      storyId: "c",
      viewportName: DEFAULT_VIEWPORT.name,
      branch: ctx.build.gitBranch,
      snapshotId: "snap2",
      screenshotPath: "/baselines/bl1.png",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    await persistCapture(ctx);

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    const byStory = new Map(rows.map((row) => [row["storyName"], row["status"]]));
    expect(byStory.get("a")).toBe("unchanged");
    expect(byStory.get("c")).toBe("changed");
  });

  it("ignores an out-of-range diffThreshold and uses the project threshold", async () => {
    const invalid: StoryEntry = { ...storyOf("a"), parameters: { diffThreshold: 5 } };
    const { ctx } = await makeContext({
      captures: [captureFor(invalid, png(4, 4, [0, 255, 0]))],
      isDefault: false,
    });
    await seedBaseline(ctx);

    await persistCapture(ctx);

    const [row] = await ctx.db.list(ctx.db.tables.snapshots);
    expect(row?.["status"]).toBe("changed");
  });

  it("approves a default-branch build with no captures", async () => {
    const { ctx } = await makeContext({ captures: [] });

    await persistCapture(ctx, new Set());

    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("approved");
  });

  it("records the baseline a snapshot was diffed against", async () => {
    const { ctx } = await makeContext({
      captures: [captureFor(storyOf("a"), png(4, 4, [0, 255, 0]))],
      isDefault: false,
    });
    await seedBaseline(ctx);

    await persistCapture(ctx);

    const [row] = await ctx.db.list(ctx.db.tables.snapshots);
    expect(row?.["baselineId"]).toBe("bl1");
    expect(row?.["baselineVersion"]).toBe("2026-01-01T00:00:00.000Z");
    expect(row?.["comparisonImagePath"]).toMatch(/^p1\/builds\/b1\/comparisons\//u);
    const frozen = await ctx.storage.read(row?.["comparisonImagePath"] as string);
    expect(frozen).toEqual(await ctx.storage.read("/baselines/bl1.png"));
    expect(parseComparisonReference(row?.["comparisonMetadata"] as string)).toMatchObject({
      baselineId: "bl1",
      baselineVersion: "2026-01-01T00:00:00.000Z",
    });
  });

  describe("one snapshot write per screenshot", () => {
    it("inserts a passing diff once, with no overlay", async () => {
      const result = await writesOf({ same: true, isDefault: false, seed: true });
      expect([result.inserts, result.updates]).toEqual([1, 0]);
      expect(result.row).toMatchObject({ status: "unchanged", diffPassed: true, diffPath: null });
      const overlay = diffPath(
        result.ctx.project.id,
        result.ctx.build.id,
        "a",
        DEFAULT_VIEWPORT.name,
      );
      await expect(result.ctx.storage.exists(overlay)).resolves.toBe(false);
    });

    it("inserts a failing diff once, keeping its overlay", async () => {
      const result = await writesOf({ same: false, isDefault: false, seed: true });
      expect([result.inserts, result.updates]).toEqual([1, 0]);
      expect(result.row).toMatchObject({ status: "changed", diffPassed: false });
      expect(result.row?.["diffPath"]).toBeTruthy();
      await expect(result.ctx.storage.exists(String(result.row?.["diffPath"]))).resolves.toBe(true);
    });

    it("inserts a story without a baseline once", async () => {
      const result = await writesOf({ same: true, isDefault: false, seed: false });
      expect([result.inserts, result.updates]).toEqual([1, 0]);
      expect(result.row?.["status"]).toBe("new");
    });

    it("inserts a default-branch story without a baseline once, already approved", async () => {
      const result = await writesOf({ same: true, isDefault: true, seed: false });
      expect(result.inserts).toBe(1);
      expect(result.row?.["status"]).toBe("approved");
    });
  });

  it("reads a pass's baselines in one query, whatever its size", async () => {
    const stories = ["a", "b", "c", "d", "e"].map((id) =>
      captureFor(storyOf(id), png(4, 4, [0, 255, 0])),
    );
    const { ctx } = await makeContext({ captures: stories, isDefault: false });
    await seedBaseline(ctx);
    const list = vi.spyOn(ctx.db, "list");

    await persistRendered(ctx);

    const baselineReads = list.mock.calls.filter(([table]) => table === ctx.db.tables.baselines);
    expect(baselineReads).toHaveLength(1);
    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.find((row) => row["storyId"] === "a")?.["baselineId"]).toBe("bl1");
  });

  it("marks snapshots of stories without a baseline as diffed against none", async () => {
    const { ctx } = await makeContext({
      captures: [captureFor(storyOf("a"), png(4, 4, [0, 255, 0]))],
    });

    await persistCapture(ctx);

    const [row] = await ctx.db.list(ctx.db.tables.snapshots);
    expect(row?.["baselineId"]).toBeNull();
    expect(row?.["baselineVersion"]).toBe("none");
  });

  it("keeps a feature-branch build in reviewing status when no captures occur", async () => {
    const { ctx } = await makeContext({ captures: [], isDefault: false });

    await persistCapture(ctx, new Set());

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows).toEqual([]);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("reviewing");
  });

  it("inherits unaffected stories from their baseline without rendering", async () => {
    const { ctx } = await makeContext({ captures: [] });
    await seedBaseline(ctx);
    const baseline = (await ctx.db.get(
      ctx.db.tables.baselines,
      "bl1",
    )) as unknown as Baseline | null;
    if (!baseline) {
      throw new Error("baseline must exist");
    }

    await persistCapture({
      ...ctx,
      inherited: [{ story: storyOf("a"), viewport: DEFAULT_VIEWPORT, baseline }],
    });

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows.map((row) => row["storyName"])).toEqual(["a"]);
    expect(rows.map((row) => row["status"])).toEqual(["unchanged"]);
    expect(rows.map((row) => row["inherited"])).toEqual([true]);
    expect(rows.map((row) => row["screenshotPath"])).toEqual(["/baselines/bl1.png"]);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("approved");
  });

  it("copies the source build when creating an inherited snapshot", async () => {
    const { ctx } = await makeContext({ captures: [] });
    await seedBaseline(ctx);
    await ctx.db.update(ctx.db.tables.baselines, "bl1", { sourceBuildId: "original-build" });
    const baseline = (await ctx.db.get(ctx.db.tables.baselines, "bl1")) as unknown as Baseline;
    await persistCapture({
      ...ctx,
      inherited: [{ story: storyOf("a"), viewport: DEFAULT_VIEWPORT, baseline }],
    });
    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    expect(rows[0]?.["sourceBuildId"]).toBe("original-build");
  });

  it("gives an inherited snapshot its baseline's findings, marked as from the baseline", async () => {
    const { ctx } = await makeContext({ captures: [] });
    await seedBaseline(ctx);
    await ctx.db.insert(ctx.db.tables.builds, {
      ...mockBuild,
      id: "original-build",
      gitSha: "abcdef0123456",
    });
    const source = await new SnapshotModel(ctx.db, ctx.tables).create("p1", "original-build", {
      storyId: "a",
      storyName: "a",
      storyTitle: "Components/Button",
      viewportName: DEFAULT_VIEWPORT.name,
      viewportWidth: DEFAULT_VIEWPORT.width,
      viewportHeight: DEFAULT_VIEWPORT.height,
      screenshotPath: "/baselines/bl1.png",
      a11yViolations: JSON.stringify(["image-alt (critical): Images need alt [img] 1 node"]),
    });
    await ctx.db.update(ctx.db.tables.baselines, "bl1", {
      snapshotId: source.id,
      sourceBuildId: "original-build",
    });
    const baseline = (await ctx.db.get(ctx.db.tables.baselines, "bl1")) as unknown as Baseline;

    await persistCapture({
      ...ctx,
      inherited: [{ story: storyOf("a"), viewport: DEFAULT_VIEWPORT, baseline }],
    });

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    const inherited = rows.find((row) => row["inherited"]);
    expect(JSON.parse(inherited?.["a11yViolations"] ?? "null")).toEqual([
      "from baseline abcdef0",
      "image-alt (critical): Images need alt [img] 1 node",
    ]);
  });

  it("mixes rendered and inherited snapshots in one build", async () => {
    const { ctx } = await makeContext({
      captures: [captureFor(storyOf("b"), png(4, 4, [0, 255, 0]))],
    });
    await seedBaseline(ctx);
    const baseline = (await ctx.db.get(
      ctx.db.tables.baselines,
      "bl1",
    )) as unknown as Baseline | null;
    if (!baseline) {
      throw new Error("baseline must exist");
    }

    await persistCapture({
      ...ctx,
      inherited: [{ story: storyOf("a"), viewport: DEFAULT_VIEWPORT, baseline }],
    });

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    const byStory = new Map(rows.map((row) => [row["storyName"], row] as const));
    expect(byStory.get("a")?.["status"]).toBe("unchanged");
    expect(byStory.get("b")?.["status"]).toBe("approved");
    expect(byStory.get("a")?.["inherited"]).toBe(true);
    const build = await ctx.db.get(ctx.db.tables.builds, "b1");
    expect(build?.["status"]).toBe("approved");
    expect(build?.["snapshotCount"]).toBe(2);
  });

  it("uses the renderer's viewport dims for a story-only viewport not in the project list", async () => {
    const tablet: Viewport = { name: "tablet", width: 834, height: 1112 };
    const { ctx } = await makeContext({
      captures: [
        {
          story: storyOf("a"),
          viewportName: tablet.name,
          viewport: tablet,
          screenshot: png(4, 4, [0, 255, 0]),
        },
      ],
    });

    await persistCapture(ctx);

    const rows = await ctx.db.list(ctx.db.tables.snapshots);
    const row = rows.find((snapshot) => snapshot["storyId"] === "a");
    expect(row?.["viewportName"]).toBe("tablet");
    expect(row?.["viewportWidth"]).toBe(834);
    expect(row?.["viewportHeight"]).toBe(1112);
  });
});

describe("finalizeBuild", () => {
  it("writes nothing when a retry starts a newer run while an old worker finalizes", async () => {
    const { ctx } = await makeContext({ captures: [] });
    await seedBaseline(ctx);
    const builds = new BuildModel(ctx.db, ctx.tables);
    const updateCounts = BuildModel.prototype.updateCounts;
    const spy = vi.spyOn(BuildModel.prototype, "updateCounts").mockImplementation(async function (
      this: BuildModel,
      id: string,
    ) {
      await this.resetStatus(id, "pending");
      return await updateCounts.call(this, id);
    });
    const removeOrphans = vi.spyOn(BaselineModel.prototype, "removeOrphans");

    await finalizeBuild(ctx, new Set(["other-story"]), new Set());

    spy.mockRestore();
    expect(removeOrphans).not.toHaveBeenCalled();
    removeOrphans.mockRestore();
    expect((await builds.get(ctx.build.id))?.status).toBe("pending");
    expect(await ctx.db.list(ctx.db.tables.baselines)).toHaveLength(1);
  });

  it("keeps the build cancelled and drops no baselines when a cancel lands during finalize", async () => {
    const { ctx } = await makeContext({ captures: [] });
    await seedBaseline(ctx);
    const builds = new BuildModel(ctx.db, ctx.tables);
    // The first check sees a live build; the cancel arrives while the counts are rolled up.
    const updateCounts = BuildModel.prototype.updateCounts;
    const spy = vi.spyOn(BuildModel.prototype, "updateCounts").mockImplementation(async function (
      this: BuildModel,
      id: string,
    ) {
      await this.setStatus(id, "cancelled");
      return await updateCounts.call(this, id);
    });
    const removeOrphans = vi.spyOn(BaselineModel.prototype, "removeOrphans");

    await finalizeBuild(ctx, new Set(["other-story"]), new Set());

    spy.mockRestore();
    expect(removeOrphans).not.toHaveBeenCalled();
    removeOrphans.mockRestore();
    expect((await builds.get(ctx.build.id))?.status).toBe("cancelled");
    expect(await ctx.db.list(ctx.db.tables.baselines)).toHaveLength(1);
  });
});
