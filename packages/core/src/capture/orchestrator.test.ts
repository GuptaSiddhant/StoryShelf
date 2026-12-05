import AdmZip from "adm-zip";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TargetLaunchError,
  type CaptureRunner,
  type RenderResult,
  type RunnerTarget,
} from "../adapters/capture-runner.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { abortableLease } from "../jobs/job-lease.ts";
import { BuildModel } from "../models/build.ts";
import { ProjectModel } from "../models/project.ts";
import { parseTestResults, summarizeTests } from "../models/test-results.ts";
import { buildScratchDir } from "../publish/scratch.ts";
import { makeDatabase, makeStorage } from "../test-helpers/fake-adapters.ts";
import { pngImageEngine } from "../test-helpers/png-image-engine.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { storybookDir, storybookZipPath } from "../utils/paths.ts";
import { verifyStorybookToken } from "../utils/storybook-token.ts";
import { executeCaptureJob } from "./orchestrator.ts";
import { leaseProgress } from "./progress.ts";
import { SignedUrlLifetimeError } from "./token-chunks.ts";

function tables(db: DatabaseAdapter) {
  return {
    builds: db.tables.builds,
    buildLabels: db.tables.buildLabels,
    snapshots: db.tables.snapshots,
    baselines: db.tables.baselines,
    projects: db.tables.projects,
    captureAttempts: db.tables.captureAttempts,
    captureLogs: db.tables.captureLogs,
  };
}

const STORY_ID = "components-button--primary";

function zipWithIndex(): Buffer {
  const zip = new AdmZip();
  zip.addFile(
    "index.json",
    Buffer.from(
      JSON.stringify({
        v: 4,
        entries: {
          [STORY_ID]: {
            id: STORY_ID,
            name: "Primary",
            title: "Components/Button",
            importPath: "./Button.stories.tsx",
            type: "story",
          },
        },
      }),
    ),
  );
  return zip.toBuffer();
}

/** A Storybook index of `count` plain stories, for the cases that need more than one. */
function zipOfStories(count: number): Buffer {
  const entries = Object.fromEntries(
    Array.from({ length: count }, (_unused, index) => [
      `s-${index}`,
      {
        id: `s-${index}`,
        name: `Story ${index}`,
        title: "Components/Button",
        importPath: "./Button.stories.tsx",
        type: "story",
      },
    ]),
  );
  const zip = new AdmZip();
  zip.addFile("index.json", Buffer.from(JSON.stringify({ v: 4, entries })));
  return zip.toBuffer();
}

/** A runner that dies when it reaches `storyId`, after streaming out the captures before it. */
function crashOnRunner(storyId: string): CaptureRunner {
  const { runner } = fakeRunner({
    render: vi.fn(async (input: Parameters<CaptureRunner["render"]>[0]) => {
      for (const story of input.stories) {
        if (story.id === storyId) {
          throw new Error("browser exploded");
        }
        // oxlint-disable-next-line no-await-in-loop -- one capture at a time, like a page pool of 1
        await input.onCapture?.({ story, viewportName: "desktop", screenshot: pngBytes() });
      }
      return { captures: [], failures: [] };
    }),
  });
  return runner;
}

function pngBytes(): Buffer {
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([header, Buffer.alloc(100)]);
}

/** What a successful engine pass returns. */
function passResult(): RenderResult {
  return {
    captures: [
      {
        story: {
          id: STORY_ID,
          title: "Components/Button",
          name: "Primary",
          importPath: "./Button.stories.tsx",
          type: "story",
        },
        viewportName: "desktop",
        screenshot: pngBytes(),
      },
    ],
    failures: [],
  };
}

function fakeRunner(overrides: Partial<CaptureRunner> = {}): {
  runner: CaptureRunner;
  render: ReturnType<typeof vi.fn>;
} {
  const result = passResult();
  const render =
    overrides.render ??
    vi.fn(async () => {
      await Promise.resolve();
      return result;
    });
  const cancel =
    overrides.cancel ??
    vi.fn(async () => {
      await Promise.resolve();
    });
  const runner: CaptureRunner = {
    metadata: { name: "Fake Runner", version: "0.0.0", kind: "fake", category: "capture-runner" },
    images: pngImageEngine(),
    render,
    cancel,
  };
  return { runner, render: render as ReturnType<typeof vi.fn> };
}

let scratchDir: string;

beforeEach(async () => {
  scratchDir = await mkdtemp(join(tmpdir(), "storyshelf-orch-"));
});

afterEach(async () => {
  await rm(scratchDir, { recursive: true, force: true });
});

/** Seconds of lifetime on the signed URL a `reach: "url"` target is given for a project with `patch`. */
async function signedUrlLifetime(patch: Record<string, unknown>): Promise<number> {
  const { buildId, render, options } = await setupBrowsers({
    browsers: '["chromium@cdp"]',
    ...patch,
  });
  (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
    { target: "chromium@cdp", reach: "url", status: "ready" },
  ];
  await executeCaptureJob(
    { buildId },
    {
      ...options,
      secret: "s3cret-s3cret-s3cret",
      publicOrigin: async () => await Promise.resolve("https://shelf.example.com"),
    },
  );
  const call = render.mock.calls[0] as [{ storybookUrl?: string }] | undefined;
  const token = /\/_s\/(?<token>[^/]+)\//u.exec(call?.[0].storybookUrl ?? "")?.[1] ?? "";
  const result = verifyStorybookToken(token, "s3cret-s3cret-s3cret", "capture");
  return result.ok ? Math.round(result.claims.expiresAt - Date.now() / 1000) : -1;
}

async function setupBrowsers(projectPatch: Record<string, unknown>): Promise<{
  db: DatabaseAdapter;
  buildId: string;
  render: ReturnType<typeof vi.fn>;
  options: Parameters<typeof executeCaptureJob>[1];
}> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const project = await new ProjectModel(db, tables(db)).create({
    name: "Browsers",
    requireVerifiedDefault: false,
  });
  await db.update(db.tables.projects, project.id, projectPatch);
  const build = await new BuildModel(db, tables(db)).create(project.id, {
    gitSha: "sha-browsers",
    gitBranch: "main",
    isDefault: true,
  });
  await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
  const { runner, render } = fakeRunner();
  return {
    db,
    buildId: build.id,
    render,
    options: { db, tables: tables(db), storage, runner, scratchDir },
  };
}

async function scratchExists(projectId: string, buildId: string): Promise<boolean> {
  return await readdir(buildScratchDir(scratchDir, projectId, buildId)).then(
    () => true,
    () => false,
  );
}

describe("executeCaptureJob", () => {
  it("loads the target, extracts, renders, and persists the capture end to end", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
      isDefault: true,
    });
    await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
    const { runner, render } = fakeRunner();

    await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    const updatedBuild = await db.get(db.tables.builds, build.id);
    expect(updatedBuild?.["status"]).toBe("approved");
    expect(render).toHaveBeenCalledTimes(1);
    const rows = await db.list(db.tables.snapshots);
    expect(rows.map((row) => row["storyName"])).toEqual(["Primary"]);
    expect(await scratchExists(project.id, build.id)).toBe(false);
  });

  it("moves no baseline and keeps the build cancelled when a cancel lands while stories render", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const builds = new BuildModel(db, tables(db));
    const build = await builds.create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
      isDefault: true,
    });
    await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
    const render = vi.fn(async () => {
      // The user cancels while the runner is busy; its captures still come back.
      await builds.setStatus(build.id, "cancelled");
      return {
        captures: [
          {
            story: {
              id: STORY_ID,
              title: "Components/Button",
              name: "Primary",
              importPath: "./Button.stories.tsx",
              type: "story" as const,
            },
            viewportName: "desktop",
            screenshot: pngBytes(),
          },
        ],
        failures: [],
      };
    });
    const { runner } = fakeRunner({ render });

    await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    expect((await db.get(db.tables.builds, build.id))?.["status"]).toBe("cancelled");
    expect(await db.list(db.tables.baselines)).toEqual([]);
  });

  it("does not persist the statics again when publishing already wrote the manifest", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
      isDefault: true,
    });
    const index = new AdmZip(zipWithIndex()).readFile("index.json") as Buffer;
    const hash = createHash("sha256").update(index).digest("hex");
    await storage.write(`content/${hash}`, index);
    const manifestKey = `${storybookDir(project.id, build.id)}/manifest.json`;
    const manifest = Buffer.from(JSON.stringify({ "index.json": hash }));
    await storage.write(manifestKey, manifest);
    const write = vi.spyOn(storage, "write");
    const readStream = vi.spyOn(storage, "readStream");
    const { runner } = fakeRunner();

    await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    const written = write.mock.calls.map(([key]) => key);
    expect(
      written.filter((key) => key.includes("/storybook/") || key.startsWith("content/")),
    ).toEqual([]);
    expect((await storage.read(manifestKey)).toString()).toBe(manifest.toString());
    // No zip was ever stored, and capture never asked for one.
    expect(readStream).not.toHaveBeenCalled();
  });

  it("removes the materialized Storybook when capture fails", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
      isDefault: true,
    });
    const index = new AdmZip(zipWithIndex()).readFile("index.json") as Buffer;
    const hash = createHash("sha256").update(index).digest("hex");
    await storage.write(`content/${hash}`, index);
    await storage.write(
      `${storybookDir(project.id, build.id)}/manifest.json`,
      Buffer.from(JSON.stringify({ "index.json": hash })),
    );
    const { runner } = fakeRunner();
    vi.spyOn(runner, "render").mockRejectedValue(new Error("boom"));

    await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    ).catch(() => null);

    expect(
      await readdir(join(scratchDir, ".storyshelf-scratch", project.id)).catch(() => []),
    ).toEqual([]);
  });

  it("records the build's use of the persisted content, so retention knows who uses it", async () => {
    const { db, buildId, options } = await setupBrowsers({});
    const recordContentUses = vi.fn(async () => await Promise.resolve([] as string[]));
    Object.assign(db, { buildReferenceLifecycle: { recordContentUses } });
    await executeCaptureJob({ buildId }, options);
    expect(recordContentUses).toHaveBeenCalledTimes(1);
    const [, usedBy, hashes] = recordContentUses.mock.calls[0] as unknown as [
      string,
      string,
      string[],
    ];
    expect(usedBy).toBe(buildId);
    expect(hashes.length).toBeGreaterThan(0);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("enforces the configured zip caps while extracting for capture", async () => {
    const { db, buildId, options } = await setupBrowsers({});
    await expect(
      executeCaptureJob(
        { buildId },
        { ...options, limits: { maxEntries: 0, maxBytes: 1_048_576 } },
      ),
    ).rejects.toThrow(/entries/u);
    expect((await new BuildModel(db, tables(db)).get(buildId))?.status).toBe("failed");
  });

  it("reports progress while it persists, apart from the attempt log", async () => {
    const { db, buildId, options } = await setupBrowsers({});
    const progress = vi.fn();

    // The fake runner hands its capture back at the end, not streamed: besides the check as the
    // pass starts, all progress is the persist.
    await executeCaptureJob({ buildId, progress }, options);

    expect(await db.list(db.tables.snapshots)).toHaveLength(1);
    expect(progress).toHaveBeenCalledTimes(2);
  });

  it("records the runner's reported environment in the baseline fingerprint", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Environment",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-env",
      gitBranch: "main",
      isDefault: true,
    });
    await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
    const { runner } = fakeRunner({
      render: vi.fn(async (input: Parameters<CaptureRunner["render"]>[0]) => {
        // Streamed like the real runners: the capture arrives through onCapture, the
        // environment only on the final result.
        await input.onCapture?.({
          story: input.stories[0] as never,
          viewportName: "desktop",
          screenshot: pngBytes(),
        });
        return {
          captures: [],
          failures: [],
          environment: { browserVersion: "124.0.1", platform: "linux-x64", deviceScaleFactor: 1 },
        };
      }),
    });

    await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    const [baseline] = await db.list(db.tables.baselines);
    expect(JSON.parse(baseline?.["fingerprint"] ?? "{}")).toMatchObject({
      browserVersion: "124.0.1",
      platform: "linux-x64",
    });
  });

  it("stores streamed captures as they arrive and persists them without re-writing", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Streaming",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-stream",
      gitBranch: "main",
      isDefault: true,
    });
    await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
    const png = pngBytes();
    const { runner } = fakeRunner({
      render: vi.fn(async (input: Parameters<CaptureRunner["render"]>[0]) => {
        // A streaming runner hands each capture over and keeps nothing.
        await input.onCapture?.({
          story: input.stories[0]!,
          viewportName: "desktop",
          screenshot: png,
        });
        return { captures: [], failures: [] };
      }),
    });
    const writes = vi.spyOn(storage, "write");

    await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    const rows = await db.list(db.tables.snapshots);
    expect(rows).toHaveLength(1);
    const stored = await storage.read(rows[0]!["screenshotPath"]);
    expect(stored.equals(png)).toBe(true);
    const shotWrites = writes.mock.calls.filter(([path]) => path === rows[0]!["screenshotPath"]);
    expect(shotWrites).toHaveLength(1);
    expect((await db.get(db.tables.builds, build.id))?.["status"]).toBe("approved");
  });

  it("records partitioning, runner lines, progress and the finish on the attempt log", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "AttemptLogs",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-logs",
      gitBranch: "main",
      isDefault: true,
    });
    const zip = new AdmZip();
    const entries = Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => [
        `components-s${i}--primary`,
        {
          id: `components-s${i}--primary`,
          name: "Primary",
          title: `Components/S${i}`,
          importPath: `./S${i}.stories.tsx`,
          type: "story",
        },
      ]),
    );
    zip.addFile("index.json", Buffer.from(JSON.stringify({ v: 4, entries })));
    await storage.write(storybookZipPath(project.id, build.id), zip.toBuffer());
    const { runner } = fakeRunner({
      render: vi.fn(async (input: Parameters<CaptureRunner["render"]>[0]) => {
        input.logger?.info({ pages: 1 }, "capture sizing");
        input.logger?.debug({ noisy: true }, "debug detail");
        for (const story of input.stories) {
          // Sequential on purpose: progress lines depend on arrival order.
          // oxlint-disable-next-line eslint/no-await-in-loop
          await input.onCapture?.({ story, viewportName: "desktop", screenshot: pngBytes() });
        }
        return { captures: [], failures: [] };
      }),
    });
    const lines: string[] = [];

    await executeCaptureJob(
      {
        buildId: build.id,
        recordLog: async (level, message) => {
          await Promise.resolve();
          lines.push(`${level}:${message}`);
        },
      },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    const order = [
      "info:affected capture partitioned",
      "info:capture sizing",
      "info:captured 10/25 screenshots",
      "info:captured 20/25 screenshots",
      "info:render pass finished",
      "info:stories rendered",
    ];
    expect(lines.filter((line) => order.includes(line))).toEqual(order);
    expect(lines.some((line) => line.includes("debug detail"))).toBe(false);
    expect(lines.some((line) => line.includes("captured 25/25"))).toBe(false);
  });

  it("reports a streamed capture that is not a PNG as a render failure", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "StreamingBad",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-stream-bad",
      gitBranch: "main",
      isDefault: true,
    });
    await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
    let rejected = "";
    const { runner } = fakeRunner({
      render: vi.fn(async (input: Parameters<CaptureRunner["render"]>[0]) => {
        await input
          .onCapture?.({
            story: input.stories[0]!,
            viewportName: "desktop",
            screenshot: Buffer.from("not a png"),
          })
          .catch((error: unknown) => {
            rejected = String(error);
          });
        return { captures: [], failures: [] };
      }),
    });

    await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    expect(rejected).toContain("not a PNG");
    expect(await db.list(db.tables.snapshots)).toHaveLength(0);
  });

  describe("modes", () => {
    const MODES = { Dark: { theme: "dark" }, Wide: { viewport: 1600 } };
    const DEFAULT_EXTRACTED = { [STORY_ID]: { modes: MODES } };

    async function setup(
      projectPatch: Record<string, unknown> = {},
      extracted: Record<string, unknown> = DEFAULT_EXTRACTED,
    ): Promise<{
      db: DatabaseAdapter;
      buildId: string;
      render: ReturnType<typeof vi.fn>;
      options: Parameters<typeof executeCaptureJob>[1];
    }> {
      const { db } = makeDatabase();
      const { storage } = makeStorage();
      const project = await new ProjectModel(db, tables(db)).create({
        name: "Modes",
        requireVerifiedDefault: false,
      });
      await db.update(db.tables.projects, project.id, projectPatch);
      const build = await new BuildModel(db, tables(db)).create(project.id, {
        gitSha: "sha-modes",
        gitBranch: "main",
        isDefault: true,
      });
      await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
      const base = fakeRunner();
      const runner: CaptureRunner = {
        ...base.runner,
        extractParameters: vi.fn(async () => {
          await Promise.resolve();
          return extracted as never;
        }),
      };
      return {
        db,
        buildId: build.id,
        render: base.render,
        options: { db, tables: tables(db), storage, runner, scratchDir },
      };
    }

    it("passes mode-enriched stories to the renderer", async () => {
      const { buildId, render, options } = await setup();
      await executeCaptureJob({ buildId }, options);
      const request = render.mock.calls[0]?.[0] as {
        stories: { parameters?: { modes?: unknown } }[];
      };
      expect(request.stories[0]?.parameters?.modes).toEqual(MODES);
    });

    it("applies the project's mode allowlist", async () => {
      const { buildId, render, options } = await setup({ modesAllowlist: '["dark"]' });
      await executeCaptureJob({ buildId }, options);
      const request = render.mock.calls[0]?.[0] as {
        stories: { parameters?: { modes?: unknown } }[];
      };
      expect(request.stories[0]?.parameters?.modes).toEqual({ Dark: { theme: "dark" } });
    });

    it("fails the build before rendering when a story exceeds the mode cap", async () => {
      const many = Object.fromEntries(
        Array.from({ length: 9 }, (_, i) => [`m${i}`, { theme: `t${i}` }]),
      );
      const { db, buildId, render, options } = await setup({}, { [STORY_ID]: { modes: many } });
      await expect(executeCaptureJob({ buildId }, options)).rejects.toThrow(
        /expands to 10 captures/u,
      );
      expect(render).not.toHaveBeenCalled();
      expect((await new BuildModel(db, tables(db)).get(buildId))?.status).toBe("failed");
    });

    it("falls back to index parameters when extraction throws", async () => {
      const { buildId, render, options } = await setup();
      (options.runner as { extractParameters: unknown }).extractParameters = vi.fn(async () => {
        await Promise.resolve();
        throw new Error("no preview");
      });
      await executeCaptureJob({ buildId }, options);
      const request = render.mock.calls[0]?.[0] as { stories: { parameters?: unknown }[] };
      expect(request.stories[0]?.parameters).toBeUndefined();
    });
  });

  describe("browsers", () => {
    it("renders each engine sequentially and persists per-engine snapshots", async () => {
      const { db, buildId, render, options } = await setupBrowsers({
        browsers: '["chromium","firefox"]',
      });
      await executeCaptureJob({ buildId }, options);

      expect(render).toHaveBeenCalledTimes(2);
      const engines = render.mock.calls.map((call) => (call[0] as { target: string }).target);
      expect(engines).toEqual(["chromium", "firefox"]);
      const rows = await db.list(db.tables.snapshots);
      expect(rows.map((row) => row["browser"])).toEqual(
        expect.arrayContaining(["chromium", "firefox"]),
      );
      expect(rows).toHaveLength(2);
    });

    it("runs axe on the primary target only", async () => {
      const { buildId, render, options } = await setupBrowsers({
        browsers: '["firefox","chromium"]',
      });
      await executeCaptureJob({ buildId }, options);
      const calls = render.mock.calls.map(
        (call) => call[0] as { target: string; runA11y: boolean },
      );
      expect(calls.map((c) => [c.target, c.runA11y])).toEqual([
        ["firefox", true],
        ["chromium", false],
      ]);
    });

    it("fails the build for a browser the runner does not support", async () => {
      const { db, buildId, render, options } = await setupBrowsers({
        browsers: '["chromium","firefox"]',
      });
      (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
        { target: "chromium", reach: "loopback", status: "ready" },
      ];
      await expect(executeCaptureJob({ buildId }, options)).rejects.toThrow(
        /firefox is not offered by this capture runner \(offered: chromium\)/u,
      );
      expect(render).not.toHaveBeenCalled();
      expect((await new BuildModel(db, tables(db)).get(buildId))?.status).toBe("failed");
    });

    it("fails the build at once, with the reason, for a target that is unavailable", async () => {
      const { db, buildId, render, options } = await setupBrowsers({
        browsers: '["chromium","firefox"]',
      });
      (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
        { target: "chromium", reach: "loopback", status: "ready" },
        {
          target: "firefox",
          reach: "loopback",
          status: { unavailable: "declared, not installed" },
        },
      ];
      await expect(executeCaptureJob({ buildId }, options)).rejects.toThrow(
        /firefox is unavailable: declared, not installed/u,
      );
      expect(render).not.toHaveBeenCalled();
      expect((await new BuildModel(db, tables(db)).get(buildId))?.status).toBe("failed");
    });

    it("renders remote targets under their own names, each with its own snapshots", async () => {
      const { db, buildId, render, options } = await setupBrowsers({
        browsers: '["chromium","chromium@grid"]',
      });
      (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
        { target: "chromium", reach: "loopback", status: "ready" },
        { target: "chromium@grid", reach: "loopback", status: "ready" },
      ];
      await executeCaptureJob({ buildId }, options);
      expect(render.mock.calls.map((call) => (call[0] as { target: string }).target)).toEqual([
        "chromium",
        "chromium@grid",
      ]);
      const rows = await db.list(db.tables.snapshots);
      expect(rows.map((row) => row["browser"])).toEqual(
        expect.arrayContaining(["chromium", "chromium@grid"]),
      );
      expect(rows).toHaveLength(2);
    });

    it("stops a job cancelled mid-render: no further pass on any target, and nothing written (#1154)", async () => {
      const { db, buildId, options } = await setupBrowsers({
        browsers: '["chromium@sprite","chromium"]',
      });
      (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
        { target: "chromium@sprite", reach: "loopback", status: "ready" },
        { target: "chromium", reach: "loopback", status: "ready" },
      ];
      const controller = new AbortController();
      const render = vi.fn(async () => {
        await Promise.resolve();
        // The consumer saw the cancel: it aborted the job's signal, and `runner.cancel` ended this render.
        controller.abort(new Error("job cancelled"));
        throw new Error("Capture cancelled");
      });
      options.runner.render = render;
      const progress = leaseProgress(abortableLease({ touch: () => {} }, controller.signal));

      await expect(executeCaptureJob({ buildId, progress }, options)).rejects.toBeInstanceOf(
        JobAbortedError,
      );
      expect(render).toHaveBeenCalledTimes(1);
      expect((await db.get(db.tables.builds, buildId))?.["status"]).not.toBe("failed");
      expect(await db.list(db.tables.snapshots)).toEqual([]);
    });

    it("keeps a URL target unavailable until a secret and a public origin exist", async () => {
      const { buildId, render, options } = await setupBrowsers({ browsers: '["chromium@cdp"]' });
      (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
        { target: "chromium@cdp", reach: "url", status: "ready" },
      ];
      await expect(executeCaptureJob({ buildId }, options)).rejects.toThrow(/no secret/u);
      const withSecret = { ...options, secret: "s3cret-s3cret-s3cret" };
      await expect(executeCaptureJob({ buildId }, withSecret)).rejects.toThrow(/no public origin/u);
      expect(render).not.toHaveBeenCalled();
      const resolved = {
        ...withSecret,
        publicOrigin: async () => await Promise.resolve("https://shelf.example.com"),
      };
      await executeCaptureJob({ buildId }, resolved);
      expect(render).toHaveBeenCalledTimes(1);
    });

    it("gives a URL target a signed Storybook URL for its renders and parameter pass, and nothing is logged", async () => {
      const { db, buildId, render, options } = await setupBrowsers({
        browsers: '["chromium@cdp","chromium"]',
      });
      const lines: string[] = [];
      const logger = pino({ level: "trace" }, { write: (chunk: string) => lines.push(chunk) });
      const extract = vi.fn(async () => await Promise.resolve({}));
      (options.runner as { extractParameters?: unknown }).extractParameters = extract;
      (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
        { target: "chromium@cdp", reach: "url", status: "ready" },
        { target: "chromium", reach: "loopback", status: "ready" },
      ];
      await executeCaptureJob(
        { buildId },
        {
          ...options,
          logger,
          secret: "s3cret-s3cret-s3cret",
          publicOrigin: async () => await Promise.resolve("https://shelf.example.com"),
        },
      );
      const urls = render.mock.calls.map(
        (call) => (call[0] as { storybookUrl?: string }).storybookUrl,
      );
      expect(urls[0]).toMatch(/^https:\/\/shelf\.example\.com\/_s\/[\w-]+\.[\w-]+\/$/u);
      expect(urls[1]).toBeUndefined();
      expect(
        (extract.mock.calls[0] as unknown as [{ storybookUrl?: string }])[0].storybookUrl,
      ).toMatch(/\/_s\//u);
      const project = await db.list(db.tables.projects);
      const token = /\/_s\/(?<token>[^/]+)\//u.exec(urls[0] ?? "")?.[1] ?? "";
      expect(verifyStorybookToken(token, "s3cret-s3cret-s3cret", "capture")).toMatchObject({
        ok: true,
        claims: { projectId: project[0]?.["id"], buildId },
      });
      expect(lines.join("")).not.toContain(token);
    });

    it("sizes the signed URL's lifetime from the stories, or from the project's override", async () => {
      // A small build derives the 2 hour floor; the project's value wins exactly.
      expect(await signedUrlLifetime({})).toBeGreaterThan(7190);
      expect(await signedUrlLifetime({ storybookUrlTtlSeconds: 600 })).toBeLessThanOrEqual(600);
      expect(await signedUrlLifetime({ storybookUrlTtlSeconds: 600 })).toBeGreaterThan(590);
    });

    it("scrubs a signed URL a runner quotes in its failure", async () => {
      const { db, buildId, options } = await setupBrowsers({ browsers: '["chromium@cdp"]' });
      (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
        { target: "chromium@cdp", reach: "url", status: "ready" },
      ];
      (options.runner as { render: unknown }).render = vi.fn(
        async (input: { storybookUrl?: string }) => {
          await Promise.resolve();
          throw new Error(`goto failed: ${input.storybookUrl}iframe.html`);
        },
      );
      await expect(
        executeCaptureJob(
          { buildId },
          {
            ...options,
            secret: "s3cret-s3cret-s3cret",
            publicOrigin: async () => await Promise.resolve("https://shelf.example.com"),
          },
        ),
      ).rejects.toThrow(/goto failed/u);
      const build = await new BuildModel(db, tables(db)).get(buildId);
      expect(build?.status).toBe("failed");
      expect(JSON.stringify(await db.list(db.tables.captureAttempts))).not.toMatch(
        /\/s\/[\w-]{20,}/u,
      );
    });

    it("does not isolate or retry a launch failure: the job fails with its reason", async () => {
      const { buildId, render, options } = await setupBrowsers({ browsers: '["firefox"]' });
      render.mockRejectedValue(new TargetLaunchError("firefox", "executable does not exist"));
      await expect(executeCaptureJob({ buildId }, options)).rejects.toThrow(
        /Cannot launch firefox: executable does not exist/u,
      );
      expect(render).toHaveBeenCalledTimes(1);
    });

    it("fails the job with the launch reason, not as a story crash, and stores nothing from the engines before it", async () => {
      const { db, buildId, render, options } = await setupBrowsers({
        browsers: '["chromium","firefox"]',
      });
      render.mockResolvedValueOnce(passResult());
      render.mockRejectedValueOnce(new TargetLaunchError("firefox", "executable does not exist"));
      const logged: string[] = [];
      const recordLog = async (_level: string, message: string): Promise<void> => {
        await Promise.resolve();
        logged.push(message);
      };
      const job = executeCaptureJob({ buildId, recordLog }, options);
      await expect(job).rejects.toBeInstanceOf(TargetLaunchError);
      await expect(job).rejects.toThrow(/Cannot launch firefox: executable does not exist/u);
      // Each engine was tried once, in order: nothing was isolated or retried as a crashing story.
      expect(render.mock.calls.map((call) => (call[0] as { target: string }).target)).toEqual([
        "chromium",
        "firefox",
      ]);
      expect((await new BuildModel(db, tables(db)).get(buildId))?.status).toBe("failed");
      // The attempt log was written (the failure is in it) and holds no crash-isolation line:
      // nothing was blamed, narrowed down or retried.
      expect(logged).toContain("capture failed");
      expect(
        logged.filter((message) =>
          /isolating|crashed the browser|crash interrupted/u.test(message),
        ),
      ).toEqual([]);
      // The launch failure is the build's error: no story is recorded as failed, and the engine that
      // rendered first has nothing stored either (no partial result).
      expect(await db.list(db.tables.snapshots)).toEqual([]);
    });

    it("refuses a later build at once, with the reason, once the target is marked unavailable", async () => {
      const { db, buildId, render, options } = await setupBrowsers({
        browsers: '["chromium","firefox"]',
      });
      const metadata = options.runner.metadata as { targets?: RunnerTarget[] };
      metadata.targets = [
        { target: "chromium", reach: "loopback", status: "ready" },
        { target: "firefox", reach: "loopback", status: "ready" },
      ];
      render.mockResolvedValueOnce(passResult());
      render.mockRejectedValueOnce(new TargetLaunchError("firefox", "executable does not exist"));
      await expect(executeCaptureJob({ buildId }, options)).rejects.toThrow(
        /Cannot launch firefox/u,
      );
      const rendered = render.mock.calls.length;
      // What the runner does when a launch cannot succeed: it marks the target with the reason.
      metadata.targets = [
        { target: "chromium", reach: "loopback", status: "ready" },
        {
          target: "firefox",
          reach: "loopback",
          status: { unavailable: "executable does not exist" },
        },
      ];

      const [project] = await new ProjectModel(db, tables(db)).list();
      const second = await new BuildModel(db, tables(db)).create(project?.id ?? "", {
        gitSha: "sha-again",
        gitBranch: "main",
        isDefault: true,
      });
      await options.storage.write(storybookZipPath(project?.id ?? "", second.id), zipWithIndex());
      await expect(executeCaptureJob({ buildId: second.id }, options)).rejects.toThrow(
        /firefox is unavailable: executable does not exist/u,
      );
      // The second build rendered nothing, not even on the engine that is fine.
      expect(render).toHaveBeenCalledTimes(rendered);
    });

    it("checks the targets after the Storybook statics are persisted and before anything renders", async () => {
      const { buildId, render, options } = await setupBrowsers({
        browsers: '["chromium","firefox"]',
      });
      (options.runner.metadata as { targets?: RunnerTarget[] }).targets = [
        { target: "chromium", reach: "loopback", status: "ready" },
      ];
      const lines: string[] = [];
      await expect(
        executeCaptureJob(
          {
            buildId,
            recordLog: async (_level, message) => {
              lines.push(message);
              await Promise.resolve();
            },
          },
          options,
        ),
      ).rejects.toThrow(/firefox is not offered/u);
      // The order is part of the contract: the statics are stored first, so the check is not free.
      expect(lines).toContain("storybook statics persisted");
      expect(render).not.toHaveBeenCalled();
    });

    it("does not isolate a signed URL lifetime failure as a story crash", async () => {
      const { buildId, render, options } = await setupBrowsers({ browsers: '["firefox"]' });
      render.mockRejectedValue(new SignedUrlLifetimeError("increase or clear the override"));
      await expect(executeCaptureJob({ buildId }, options)).rejects.toThrow(/increase or clear/u);
      expect(render).toHaveBeenCalledTimes(1);
    });

    it("rejects more than three engines", async () => {
      const { buildId, options } = await setupBrowsers({
        browsers: '["chromium","firefox","webkit","chrome"]',
      });
      await expect(executeCaptureJob({ buildId }, options)).rejects.toThrow(/At most 3/u);
    });
  });

  it("marks the build failed when the renderer rejects", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
    });
    await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
    const { runner } = fakeRunner({
      render: vi.fn(async () => {
        await Promise.resolve();
        throw new Error("browser exploded");
      }),
    });

    await expect(
      executeCaptureJob(
        { buildId: build.id },
        { db, tables: tables(db), storage, runner, scratchDir },
      ),
    ).rejects.toThrow("browser exploded");

    const updatedBuild = await db.get(db.tables.builds, build.id);
    expect(updatedBuild?.["status"]).toBe("failed");
  });

  it("fails only the story that crashed the browser and keeps the rest", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
    });
    await storage.write(storybookZipPath(project.id, build.id), zipOfStories(4));

    await expect(
      executeCaptureJob(
        { buildId: build.id },
        { db, tables: tables(db), storage, runner: crashOnRunner("s-2"), scratchDir },
      ),
    ).resolves.toMatchObject({ storyCount: 4, failedCount: 1 });

    const rows = await db.list(db.tables.snapshots);
    expect(new Set(rows.map((row) => String(row["storyId"])))).toEqual(
      new Set(["s-0", "s-1", "s-3"]),
    );
    expect((await db.get(db.tables.builds, build.id))?.["status"]).toBe("failed");
  });

  it("cancels the runner and fails the build when render times out", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
    });
    await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
    const cancel = vi.fn(async () => {
      await Promise.resolve();
    });
    const hanging = new Promise<RenderResult>(() => {});
    const { runner } = fakeRunner({
      render: vi.fn(async () => await hanging),
      cancel,
    });

    await expect(
      executeCaptureJob(
        { buildId: build.id },
        { db, tables: tables(db), storage, runner, scratchDir, renderTimeoutMs: 50 },
      ),
    ).rejects.toThrow("timed out");

    // The whole-build render is its own run, keyed by the build id.
    expect(cancel).toHaveBeenCalledWith(build.id, build.id);
    const timedOut = await db.get(db.tables.builds, build.id);
    expect(timedOut?.["status"]).toBe("failed");
  });

  it("persists statics before render so preview survives render failure", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
    });
    const zip = new AdmZip();
    zip.addFile("iframe.html", Buffer.from("<html>preview</html>"));
    zip.addFile(
      "index.json",
      Buffer.from(
        JSON.stringify({
          v: 4,
          entries: {
            story: {
              id: "story",
              name: "Story",
              title: "Title",
              importPath: "./Story.stories.tsx",
              type: "story",
            },
          },
        }),
      ),
    );
    await storage.write(storybookZipPath(project.id, build.id), zip.toBuffer());
    const { runner } = fakeRunner({
      render: vi.fn(async () => {
        await Promise.resolve();
        throw new Error("browser exploded");
      }),
    });

    await expect(
      executeCaptureJob(
        { buildId: build.id },
        { db, tables: tables(db), storage, runner, scratchDir },
      ),
    ).rejects.toThrow("browser exploded");

    const manifest = JSON.parse(
      (await storage.read(`${storybookDir(project.id, build.id)}/manifest.json`)).toString(),
    ) as Record<string, string>;
    expect(await storage.exists(`content/${manifest["iframe.html"]}`)).toBe(true);
    // Scratch is gone even though the capture failed; persisted statics remain in storage.
    expect(await scratchExists(project.id, build.id)).toBe(false);
    const failedBuild = await db.get(db.tables.builds, build.id);
    expect(failedBuild?.["status"]).toBe("failed");
  });

  it("does not capture a build that was cancelled before the job ran", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const builds = new BuildModel(db, tables(db));
    const build = await builds.create(project.id, { gitSha: "sha-abc", gitBranch: "main" });
    await builds.setStatus(build.id, "cancelled");
    const { runner, render } = fakeRunner();

    const summary = await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    expect(summary).toEqual({ storyCount: 0, failedCount: 0 });
    expect(render).not.toHaveBeenCalled();
    expect((await builds.get(build.id))?.status).toBe("cancelled");
  });

  it("leaves a build cancelled mid-capture cancelled when the capture finishes late", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const builds = new BuildModel(db, tables(db));
    const build = await builds.create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
      isDefault: true,
    });
    await storage.write(storybookZipPath(project.id, build.id), zipWithIndex());
    const inner = fakeRunner();
    const { runner } = fakeRunner({
      render: vi.fn(async (input: Parameters<CaptureRunner["render"]>[0]) => {
        await builds.setStatus(build.id, "cancelled");
        return await inner.runner.render(input);
      }),
    });

    await executeCaptureJob(
      { buildId: build.id },
      { db, tables: tables(db), storage, runner, scratchDir },
    );

    expect((await builds.get(build.id))?.status).toBe("cancelled");
  });

  it("throws when the build does not exist", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    await expect(
      executeCaptureJob(
        { buildId: "missing" },
        { db, tables: tables(db), storage, runner: fakeRunner().runner, scratchDir },
      ),
    ).rejects.toThrow("Build not found");
  });

  it("blocks path traversal in the streamed extract", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await new ProjectModel(db, tables(db)).create({
      name: "Orchestrator",
      requireVerifiedDefault: false,
    });
    const build = await new BuildModel(db, tables(db)).create(project.id, {
      gitSha: "sha-abc",
      gitBranch: "main",
    });
    const evil = new AdmZip();
    evil.addFile("index.json", Buffer.from(JSON.stringify({ v: 4, entries: {} })));
    evil.addFile("placeholder.txt", Buffer.from("escape"));
    const evilEntry = evil.getEntries().find((entry) => entry.entryName === "placeholder.txt");
    if (!evilEntry) {
      throw new Error("test setup failed: placeholder entry missing");
    }
    // AdmZip sanitizes traversal on write; rename post-hoc to craft the attack.
    evilEntry.entryName = "../../evil.txt";
    await storage.write(storybookZipPath(project.id, build.id), evil.toBuffer());
    const { runner } = fakeRunner();

    await expect(
      executeCaptureJob(
        { buildId: build.id },
        { db, tables: tables(db), storage, runner, scratchDir },
      ),
    ).rejects.toThrow("path traversal");

    const updatedBuild = await db.get(db.tables.builds, build.id);
    expect(updatedBuild?.["status"]).toBe("failed");
  });

  describe("Storybook tests", () => {
    const TEST_ID = `${STORY_ID}:renders`;

    function zipWithTest(): Buffer {
      const zip = new AdmZip();
      const entries = {
        [STORY_ID]: {
          id: STORY_ID,
          name: "Primary",
          title: "Components/Button",
          importPath: "./Button.stories.tsx",
          type: "story",
          subtype: "story",
        },
        [TEST_ID]: {
          id: TEST_ID,
          name: "renders",
          title: "Components/Button",
          importPath: "./Button.stories.tsx",
          type: "story",
          subtype: "test",
          parent: STORY_ID,
        },
      };
      zip.addFile("index.json", Buffer.from(JSON.stringify({ v: 5, entries })));
      return zip.toBuffer();
    }

    async function setupTests(runTests: boolean) {
      const { db, buildId, options } = await setupBrowsers(runTests ? { runTests: true } : {});
      const build = await new BuildModel(db, tables(db)).get(buildId);
      await options.storage.write(storybookZipPath(build?.projectId ?? "", buildId), zipWithTest());
      return { db, buildId, options };
    }

    it("runs them for a project that turned tests on, and fails the build when one fails", async () => {
      const { db, buildId, options } = await setupTests(true);
      const runTests = vi.fn(async () => {
        await Promise.resolve();
        return [{ storyId: TEST_ID, status: "failed" as const, error: "boom", durationMs: 3 }];
      });
      options.runner.runTests = runTests;

      const summary = await executeCaptureJob({ buildId }, options);

      expect(summary.failedCount).toBe(1);
      const build = await new BuildModel(db, tables(db)).get(buildId);
      expect(build?.status).toBe("failed");
      const stored = parseTestResults(build?.testResults);
      expect(stored.map((r) => [r.id, r.status, r.error])).toEqual([[TEST_ID, "failed", "boom"]]);
      // A test is not a story: no snapshot of it, no render of it.
      expect((await db.list(db.tables.snapshots)).map((row) => row["storyId"])).toEqual([STORY_ID]);
      const rendered = (options.runner.render as ReturnType<typeof vi.fn>).mock.calls[0] as [
        { stories: { id: string }[] },
      ];
      expect(rendered[0].stories.map((s) => s.id)).toEqual([STORY_ID]);
    });

    it("keeps a build with only passing tests approved and records them", async () => {
      const { db, buildId, options } = await setupTests(true);
      options.runner.runTests = async () => {
        await Promise.resolve();
        return [{ storyId: TEST_ID, status: "passed" as const, durationMs: 2 }];
      };
      await executeCaptureJob({ buildId }, options);
      const build = await new BuildModel(db, tables(db)).get(buildId);
      expect(build?.status).toBe("approved");
      expect(summarizeTests(parseTestResults(build?.testResults))).toEqual({
        total: 1,
        passed: 1,
        failed: 0,
      });
    });

    it("does not run them unless the project asks", async () => {
      const { db, buildId, options } = await setupTests(false);
      const runTests = vi.fn(async () => []);
      options.runner.runTests = runTests;
      await executeCaptureJob({ buildId }, options);
      expect(runTests).not.toHaveBeenCalled();
      expect((await new BuildModel(db, tables(db)).get(buildId))?.testResults).toBeFalsy();
    });
  });
});
