import { PNG } from "pngjs";
import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { StoryEntry, Viewport } from "../adapters/story-source.ts";
import type { CaptureContext } from "../capture/pipeline-context.ts";
import type { Build } from "../schema/build.ts";
import type { Project } from "../schema/project.ts";
import { makeDatabase, makeStorage } from "./fake-adapters.ts";
import { pngImageEngine } from "./png-image-engine.ts";
import { BUILD_ROW_DEFAULTS, PROJECT_ROW_DEFAULTS } from "./row-defaults.ts";

export const CONTEXT_VIEWPORT: Viewport = { name: "mobile", width: 320, height: 480 };

const PROJECT: Project = {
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

const BUILD: Build = {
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

export function storyEntry(id: string): StoryEntry {
  return { id, title: "Components/Button", name: id, type: "story" };
}

/** A solid-colour PNG. */
export function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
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

export function renderedOf(story: StoryEntry, screenshot: Buffer): RenderedSnapshot {
  return { story, viewportName: CONTEXT_VIEWPORT.name, screenshot };
}

/** A capture context over fake adapters, with its build row already inserted. */
export async function makeCaptureContext(
  options: { captures?: RenderedSnapshot[]; isDefault?: boolean; branch?: string } = {},
): Promise<CaptureContext> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const build: Build = {
    ...BUILD,
    isDefault: options.isDefault ?? true,
    gitBranch: options.branch ?? BUILD.gitBranch,
  };
  await db.insert(db.tables.builds, build);
  return {
    db,
    tables: {
      builds: db.tables.builds,
      buildLabels: db.tables.buildLabels,
      snapshots: db.tables.snapshots,
      baselines: db.tables.baselines,
    },
    storage,
    images: pngImageEngine(),
    project: PROJECT,
    build,
    viewports: [CONTEXT_VIEWPORT],
    captures: options.captures ?? [],
  };
}

/** Insert a baseline for story `a` at the context's viewport and branch, with a stored screenshot. */
export async function seedContextBaseline(
  ctx: CaptureContext,
  options: { id?: string; storyId?: string; color?: [number, number, number] } = {},
): Promise<string> {
  const id = options.id ?? "bl1";
  const path = `/baselines/${id}.png`;
  await ctx.db.insert(ctx.db.tables.baselines, {
    id,
    projectId: ctx.project.id,
    storyId: options.storyId ?? "a",
    viewportName: CONTEXT_VIEWPORT.name,
    branch: ctx.build.gitBranch,
    snapshotId: "snap1",
    screenshotPath: path,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await ctx.storage.write(path, solidPng(4, 4, options.color ?? [255, 0, 0]));
  return path;
}
