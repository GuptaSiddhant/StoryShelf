import { PNG } from "pngjs";
import { describe, expect, it, vi } from "vitest";
import type { CaptureEnvironment, RenderedSnapshot } from "../adapters/capture-runner.ts";
import { ReferenceGenerationConflict, type BuildReferenceLifecycle } from "../adapters/database.ts";
import { BaselineWriteConflict } from "../models/baseline-conflict.ts";
import { BaselineModel } from "../models/baseline.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import type { Baseline } from "../schema/baseline.ts";
import type { Build } from "../schema/build.ts";
import type { Project } from "../schema/project.ts";
import { makeDatabase, makeStorage } from "../test-helpers/fake-adapters.ts";
import { pngImageEngine } from "../test-helpers/png-image-engine.ts";
import { REMEASURED_IN, type EnvironmentChange } from "./fingerprint.ts";
import { persistCapture, type CaptureContext } from "./pipeline.ts";
import { snapshotEnvironment } from "./snapshot-environment.ts";

const VIEWPORT = { name: "desktop", width: 1280, height: 720 };
const STAMP = "2026-01-01T00:00:00.000Z";

const project = {
  id: "p1",
  name: "P",
  slug: "p",
  gitRepository: null,
  gitDefaultBranch: "main",
  pixelThreshold: 0.1,
  maxDiffRatio: 0.01,
  publicBranchRegex: null,
  executePlay: false,
  playTimeoutMs: 10_000,
  storybookMeta: null,
  createdAt: STAMP,
  updatedAt: STAMP,
} as Project;

const ENV_A: CaptureEnvironment = {
  browserVersion: "124.0.1",
  platform: "linux-x64",
  deviceScaleFactor: 1,
  fontsHash: "fonts-a",
};
const ENV_B: CaptureEnvironment = { ...ENV_A, browserVersion: "126.0.0" };

function png(rgb: [number, number, number], width = 4): Buffer {
  const image = new PNG({ width, height: 4 });
  for (let index = 0; index < image.data.length; index += 4) {
    [image.data[index], image.data[index + 1], image.data[index + 2]] = rgb;
    image.data[index + 3] = 255;
  }
  return PNG.sync.write(image);
}

const RED = png([255, 0, 0]);
const GREEN = png([0, 255, 0]);

function failingLifecycle(error: Error): BuildReferenceLifecycle {
  return {
    referenceGeneration: async () => await Promise.resolve(0),
    replaceManyFencedReferences: async () => {
      throw error;
    },
    replaceFencedReferences: async () => {
      throw error;
    },
    claimDeletion: async () => "missing",
    listDeleting: async () => [],
    releaseBuildContent: async () => "not-deleting",
    markStorageDeleted: async () => "not-deleting",
    completeDeletion: async () => "not-deleting",
    recordContentUses: async () => [],
    contentUsage: async () => ({ bytes: 0, blobs: 0, unsized: 0 }),
    claimContent: async () => [],
    holdsContentClaim: async () => false,
    abandonContentClaim: async () => {},
    finishContentCollection: async () => {},
  };
}

function capture(
  screenshot: Buffer,
  environment?: CaptureEnvironment,
  viewport = VIEWPORT,
): RenderedSnapshot {
  return {
    story: { id: "a", title: "Button", name: "Primary", type: "story" },
    viewportName: viewport.name,
    viewport,
    screenshot,
    ...(environment ? { environment } : {}),
  };
}

/** One shared database and storage across runs, so a later build sees the earlier baseline. */
function world() {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  let count = 0;
  const run = async (options: {
    shot: Buffer;
    environment?: CaptureEnvironment;
    isDefault: boolean;
    branch?: string;
    viewport?: typeof VIEWPORT;
    images?: CaptureContext["images"];
  }): Promise<CaptureContext> => {
    count += 1;
    const build = {
      id: `b${count}`,
      projectId: "p1",
      gitSha: `sha-${count}`,
      gitBranch: options.branch ?? (options.isDefault ? "main" : "feature/x"),
      isDefault: options.isDefault,
      status: "capturing",
      createdAt: STAMP,
      updatedAt: STAMP,
    } as Build;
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
      images: options.images ?? pngImageEngine(),
      project,
      build,
      viewports: [VIEWPORT],
      captures: [capture(options.shot, options.environment, options.viewport)],
    };
    await persistCapture(ctx);
    return ctx;
  };
  const snapshotOf = async (buildId: string) =>
    (await db.list(db.tables.snapshots)).find((row) => row["buildId"] === buildId);
  const baselines = async () => (await db.list(db.tables.baselines)) as unknown as Baseline[];
  return { db, storage, objects, run, snapshotOf, baselines };
}

describe("capture environment migration", () => {
  it("records the fingerprint on the baseline of a default-branch capture", async () => {
    const { run, baselines, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const [baseline] = await baselines();
    expect(baseline?.fingerprint).toBeTruthy();
    expect(JSON.parse(baseline?.fingerprint ?? "{}")).toMatchObject({
      engine: "chromium",
      browserVersion: "124.0.1",
    });
    expect((await snapshotOf("b1"))?.["infraHash"]).toBe(baseline?.infraHash);
  });

  it("accepts a changed environment, compares the images and rewrites the default baseline", async () => {
    const { run, baselines, snapshotOf, objects } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const before = (await baselines())[0];

    // Different pixels AND a different browser build: it is a migration, not a regression.
    await run({ shot: GREEN, environment: ENV_B, isDefault: true });
    const snapshot = await snapshotOf("b2");

    expect(snapshot).toMatchObject({
      status: "unchanged",
      diffPassed: false,
      diffPixels: 16,
      diffRatio: 1,
    });
    // The regression a migration could hide stays visible: overlay stored, old image frozen.
    expect(objects.has(String(snapshot?.["diffPath"]))).toBe(true);
    expect(objects.get(String(snapshot?.["comparisonImagePath"]))?.equals(RED)).toBe(true);
    const change = JSON.parse(snapshot?.["envChange"] ?? "null") as EnvironmentChange;
    expect(change.changed).toEqual(["browserVersion"]);
    expect(change.from?.browserVersion).toBe("124.0.1");
    expect(change.to.browserVersion).toBe("126.0.0");
    expect(change.migration).toEqual({ compared: true });

    const after = (await baselines())[0];
    expect(after?.infraHash).not.toBe(before?.infraHash);
    expect(JSON.parse(after?.fingerprint ?? "{}").browserVersion).toBe("126.0.0");
    expect(objects.get(after?.screenshotPath ?? "")?.equals(GREEN)).toBe(true);
  });

  it("still migrates when the images cannot be compared, and says so instead of reporting zero", async () => {
    const { run, baselines, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    await run({
      shot: GREEN,
      environment: ENV_B,
      isDefault: true,
      images: { ...pngImageEngine(), compare: async () => await Promise.reject(new Error("bad")) },
    });
    const snapshot = await snapshotOf("b2");
    expect(snapshot).toMatchObject({
      status: "unchanged",
      diffPath: null,
      diffPixels: null,
      diffRatio: null,
      diffPassed: null,
    });
    const change = JSON.parse(String(snapshot?.["envChange"])) as EnvironmentChange;
    expect(change.migration).toEqual({ compared: false });
    expect((await baselines())[0]?.snapshotId).toBe(snapshot?.["id"]);
  });

  it("still diffs a feature-branch snapshot under a changed environment", async () => {
    const { run, baselines, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const before = (await baselines())[0];

    // A real change must not be auto-accepted just because main has not re-rendered yet.
    await run({ shot: GREEN, environment: ENV_B, isDefault: false });
    const snapshot = await snapshotOf("b2");

    expect(snapshot?.["status"]).toBe("changed");
    expect(snapshot?.["diffPixels"]).toBeGreaterThan(0);
    const change = JSON.parse(snapshot?.["envChange"] ?? "null") as EnvironmentChange;
    expect(change.changed).toEqual(["browserVersion"]);
    expect(change.migration).toBeUndefined();
    const after = await baselines();
    expect(after).toHaveLength(1);
    expect(after[0]?.updatedAt).toBe(before?.updatedAt);
    expect(after[0]?.infraHash).toBe(before?.infraHash);
  });

  it("passes an identical feature-branch snapshot under a changed environment", async () => {
    const { run, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    await run({ shot: RED, environment: ENV_B, isDefault: false });
    const snapshot = await snapshotOf("b2");
    expect(snapshot?.["status"]).toBe("unchanged");
    expect(snapshot?.["envChange"]).toBeTruthy();
  });

  it("diffs a capture with no environment instead of migrating, and keeps the fingerprint", async () => {
    const { run, baselines, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });

    // Spooled before a browser crash: no environment reported.
    await run({ shot: GREEN, isDefault: false });
    expect(await snapshotOf("b2")).toMatchObject({ status: "changed", envChange: null });

    await run({ shot: GREEN, isDefault: true });
    expect(await snapshotOf("b3")).toMatchObject({ status: "approved", envChange: null });
    const [baseline] = await baselines();
    expect(JSON.parse(baseline?.fingerprint ?? "{}")).toMatchObject({
      browserVersion: "124.0.1",
      platform: "linux-x64",
      fontsHash: "fonts-a",
    });

    // The next healthy build is not a migration either: it diffs.
    await run({ shot: RED, environment: ENV_A, isDefault: false });
    expect(await snapshotOf("b4")).toMatchObject({ status: "changed", envChange: null });
  });

  it("fills a baseline's unknown components once a capture reports them", async () => {
    const { run, baselines } = world();
    await run({ shot: RED, isDefault: true });
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const [baseline] = await baselines();
    expect(JSON.parse(baseline?.fingerprint ?? "{}").browserVersion).toBe("124.0.1");
  });

  it("diffs a viewport size change from story code instead of migrating", async () => {
    const { run, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    await run({
      shot: png([255, 0, 0], 6),
      environment: ENV_A,
      isDefault: false,
      viewport: { ...VIEWPORT, width: 1440 },
    });
    const snapshot = await snapshotOf("b2");
    expect(snapshot).toMatchObject({ status: "changed", envChange: null, diffPassed: false });
  });

  it("still diffs when the environment is unchanged", async () => {
    const { run, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    await run({ shot: GREEN, environment: ENV_A, isDefault: false });
    const snapshot = await snapshotOf("b2");
    expect(snapshot?.["status"]).toBe("changed");
    expect(snapshot?.["envChange"]).toBeNull();
    expect(snapshot?.["diffPixels"]).toBeGreaterThan(0);
  });

  it("names every component that changed", async () => {
    const { run, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    await run({
      shot: RED,
      environment: { ...ENV_B, platform: "darwin-arm64", fontsHash: "fonts-b" },
      isDefault: false,
    });
    const change = JSON.parse(
      (await snapshotOf("b2"))?.["envChange"] ?? "null",
    ) as EnvironmentChange;
    expect(change.changed).toEqual(["browserVersion", "platform", "fontsHash"]);
  });

  it("does not treat a baseline from before fingerprints as a migration, and backfills it", async () => {
    const { db, run, baselines, snapshotOf } = world();
    // A baseline as an older version wrote it: an infra hash but no fingerprint.
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const [seeded] = await baselines();
    await db.update(db.tables.baselines, seeded?.id ?? "", {
      infraHash: "legacy-hash",
      fingerprint: null,
    });

    await run({ shot: RED, environment: ENV_B, isDefault: true });
    const snapshot = await snapshotOf("b2");
    expect(snapshot?.["envChange"]).toBeNull();
    expect(snapshot?.["status"]).toBe("unchanged");
    const [after] = await baselines();
    expect(after?.fingerprint).toBeTruthy();
    expect(after?.infraHash).not.toBe("legacy-hash");

    // The next environment change is now detected.
    await run({ shot: GREEN, environment: ENV_A, isDefault: false });
    expect((await snapshotOf("b3"))?.["envChange"]).toBeTruthy();
  });

  it.each([
    ["baseline", new BaselineWriteConflict("Baseline changed during fingerprint backfill; retry")],
    ["reference", new ReferenceGenerationConflict("Stale reference generation")],
  ])("keeps the snapshot when fingerprint backfill loses a %s race", async (_kind, error) => {
    const { db, run, baselines, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const [seeded] = await baselines();
    await db.update(db.tables.baselines, seeded?.id ?? "", {
      infraHash: "legacy-hash",
      fingerprint: null,
    });
    Object.assign(db, { buildReferenceLifecycle: failingLifecycle(error) });

    await run({ shot: RED, environment: ENV_B, isDefault: true });

    expect((await snapshotOf("b2"))?.["status"]).toBe("unchanged");
    expect((await baselines())[0]?.fingerprint).toBeNull();
  });

  it("keeps the identity of a baseline stored before measurement versions: same environment, no change", async () => {
    const { db, run, baselines, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const [seeded] = await baselines();
    // The fingerprint as an older version stored it: no `measurementVersion` field.
    const { measurementVersion, ...legacy } = JSON.parse(seeded?.fingerprint ?? "{}") as Record<
      string,
      unknown
    >;
    expect(measurementVersion).toBe(1);
    await db.update(db.tables.baselines, seeded?.id ?? "", { fingerprint: JSON.stringify(legacy) });

    for (const isDefault of [true, false]) {
      // eslint-disable-next-line no-await-in-loop -- sequential builds share one world
      const ctx = await run({ shot: RED, environment: ENV_A, isDefault });
      // eslint-disable-next-line no-await-in-loop -- sequential builds share one world
      const snapshot = await snapshotOf(ctx.build.id);
      expect(snapshot?.["envChange"]).toBeNull();
      expect(snapshot?.["status"]).toBe("unchanged");
      expect(snapshot?.["infraHash"]).toBe(seeded?.infraHash);
    }
  });

  it("never migrates, and diffs, when only a re-measured component differs across versions", async () => {
    const { db, run, baselines, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const [seeded] = await baselines();
    // A baseline measured under an older version whose fonts value differs from today's reading.
    const older = { ...JSON.parse(seeded?.fingerprint ?? "{}"), measurementVersion: 0 };
    await db.update(db.tables.baselines, seeded?.id ?? "", {
      fingerprint: JSON.stringify({ ...older, fontsHash: "old-way" }),
    });
    REMEASURED_IN[1] = ["fontsHash"];
    try {
      // On the default branch a real environment change would migrate without a diff.
      const ctx = await run({ shot: GREEN, environment: ENV_A, isDefault: true });
      const snapshot = await snapshotOf(ctx.build.id);
      expect(snapshot?.["diffPixels"]).toBeGreaterThan(0);
      const change = JSON.parse(snapshot?.["envChange"] ?? "{}") as EnvironmentChange;
      expect(change.changed).toEqual([]);
      expect(change.unknown).toEqual(["fontsHash"]);
      // A component measured the same way in both versions still migrates.
      const real = await run({
        shot: GREEN,
        environment: { ...ENV_A, browserVersion: "130.0.0" },
        isDefault: true,
      });
      const migrated = await snapshotOf(real.build.id);
      const realChange = JSON.parse(migrated?.["envChange"] ?? "{}") as EnvironmentChange;
      expect(realChange.changed).toEqual(["browserVersion"]);
      expect(realChange.migration).toEqual({ compared: true });
    } finally {
      delete REMEASURED_IN[1];
    }
  });

  it("is stable for runners that report no environment", async () => {
    const { run, snapshotOf } = world();
    await run({ shot: RED, isDefault: true });
    await run({ shot: GREEN, isDefault: false });
    expect((await snapshotOf("b2"))?.["status"]).toBe("changed");
    expect((await snapshotOf("b2"))?.["envChange"]).toBeNull();
  });
});

/** Approve a build's snapshot as the approve route does: its own image and environment. */
async function approve(db: CaptureContext["db"], storage: CaptureContext["storage"], id: string) {
  const [snapshot] = await new SnapshotModel(db).listByBuild(id);
  if (!snapshot) throw new Error("no snapshot");
  const { infraHash, fingerprint } = snapshotEnvironment(snapshot);
  return await new BaselineModel(db, db.tables, storage).upsert(
    "p1",
    snapshot.storyId,
    snapshot.viewportName,
    "feature/x",
    snapshot.id,
    snapshot.screenshotPath,
    infraHash,
    { fingerprint },
  );
}

describe("approving a capture from a new environment (#1711)", () => {
  it.each([
    ["changed pixels", GREEN],
    ["the same pixels", RED],
  ])("moves the baseline's environment with the image: %s", async (_kind, shot) => {
    const { db, storage, run, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const branch = await run({ shot, environment: ENV_B, isDefault: false });
    const baseline = await approve(db, storage, branch.build.id);
    expect(JSON.parse(baseline.fingerprint ?? "{}")).toMatchObject(ENV_B);
    expect(baseline.infraHash).toBe((await snapshotOf("b2"))?.["infraHash"]);

    const next = await run({ shot, environment: ENV_B, isDefault: false });
    expect(await snapshotOf(next.build.id)).toMatchObject({
      status: "unchanged",
      envChange: null,
    });
  });

  it("keeps a first capture's hash with unknown components, and reports no change after", async () => {
    const { db, storage, run, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: false });
    const baseline = await approve(db, storage, "b1");
    expect(baseline.infraHash).toBe((await snapshotOf("b1"))?.["infraHash"]);
    expect(baseline.fingerprint).toBeNull();

    const next = await run({ shot: RED, environment: ENV_A, isDefault: false });
    expect(await snapshotOf(next.build.id)).toMatchObject({
      status: "unchanged",
      envChange: null,
    });
  });
});

const contentObjects = (objects: Map<string, Buffer>): string[] =>
  [...objects.keys()].filter((key) => key.startsWith("p1/content/") && key.endsWith(".png"));

describe("content-addressed screenshots", () => {
  it("stores each distinct screenshot once and points snapshots and baselines at it", async () => {
    const { run, objects, baselines, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const [baseline] = await baselines();
    const snapshot = await snapshotOf("b1");
    expect(baseline?.screenshotPath).toMatch(/^p1\/content\/[0-9a-f]{64}\.png$/u);
    expect(snapshot?.["screenshotPath"]).toBe(baseline?.screenshotPath);
    expect(contentObjects(objects)).toHaveLength(1);
  });

  it("reuses unchanged content and freezes the comparison for the consuming build", async () => {
    const { run, storage, objects, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const write = vi.spyOn(storage, "write");
    const read = vi.spyOn(storage, "read");

    await run({ shot: RED, environment: ENV_A, isDefault: false });
    const snapshot = await snapshotOf("b2");

    expect(snapshot).toMatchObject({ status: "unchanged", diffPassed: true, diffPixels: 0 });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith(snapshot?.["comparisonImagePath"], RED);
    expect(read).toHaveBeenCalledTimes(1);
    expect(snapshot?.["comparisonImagePath"]).toMatch(/^p1\/builds\/b2\/comparisons\//u);
    expect(contentObjects(objects)).toHaveLength(1);
  });

  it("keeps the old object when a baseline moves to new pixels", async () => {
    const { run, objects, baselines } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    await run({ shot: GREEN, environment: ENV_A, isDefault: true });
    const [baseline] = await baselines();
    expect(objects.get(baseline?.screenshotPath ?? "")?.equals(GREEN)).toBe(true);
    // The superseded screenshot is still there for earlier builds; the sweep reclaims it later.
    expect(contentObjects(objects)).toHaveLength(2);
  });

  it("still diffs different pixels", async () => {
    const { run, snapshotOf } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    await run({ shot: GREEN, environment: ENV_A, isDefault: false });
    expect((await snapshotOf("b2"))?.["status"]).toBe("changed");
  });
});

/** A first capture on `feature/x`, approved: the baseline has the hash and no fingerprint. */
async function approvedFirstCapture() {
  const shared = world();
  await shared.run({ shot: RED, environment: ENV_A, isDefault: false });
  const seeded = await approve(shared.db, shared.storage, "b1");
  expect(seeded.fingerprint).toBeNull();
  return { ...shared, seeded };
}

describe("backfilling a branch baseline's fingerprint (#1717)", () => {
  it("fills it from a capture in the same environment, and reports the next change", async () => {
    const { run, baselines, snapshotOf, seeded } = await approvedFirstCapture();
    await run({ shot: GREEN, environment: ENV_A, isDefault: false });

    const [after] = await baselines();
    expect(JSON.parse(after?.fingerprint ?? "{}")).toMatchObject(ENV_A);
    expect(after).toMatchObject({
      infraHash: seeded.infraHash,
      screenshotPath: seeded.screenshotPath,
      snapshotId: seeded.snapshotId,
      sourceBuildId: seeded.sourceBuildId,
      updatedAt: seeded.updatedAt,
    });
    expect((await snapshotOf("b2"))?.["status"]).toBe("changed");

    await run({ shot: RED, environment: ENV_B, isDefault: false });
    expect((await snapshotOf("b3"))?.["envChange"]).toBeTruthy();
  });

  it("leaves it unknown for a capture with a different hash", async () => {
    const { run, baselines } = await approvedFirstCapture();
    await run({ shot: RED, environment: ENV_B, isDefault: false });
    expect((await baselines())[0]?.fingerprint).toBeNull();
  });

  it("never writes a baseline inherited from another branch", async () => {
    const { db, run, baselines } = world();
    await run({ shot: RED, environment: ENV_A, isDefault: true });
    const [seeded] = await baselines();
    await db.update(db.tables.baselines, seeded?.id ?? "", { fingerprint: null });

    await run({ shot: RED, environment: ENV_A, isDefault: false });
    expect((await baselines())[0]?.fingerprint).toBeNull();
  });

  it("leaves a baseline that moved since it was read", async () => {
    const { db, run, baselines, seeded } = await approvedFirstCapture();
    const engine = pngImageEngine();
    await run({
      shot: GREEN,
      environment: ENV_A,
      isDefault: false,
      images: {
        ...engine,
        // Another approval moves the baseline while this story is being compared.
        compare: async (...args) => {
          await db.update(db.tables.baselines, seeded.id, { updatedAt: STAMP });
          return await engine.compare(...args);
        },
      },
    });
    expect((await baselines())[0]?.fingerprint).toBeNull();
  });
});
