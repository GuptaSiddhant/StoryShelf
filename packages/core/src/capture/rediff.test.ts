import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { migratedCounts } from "../models/environment-migration.ts";
import type { Build } from "../schema/build.ts";
import type { Project } from "../schema/project.ts";
import { createLatch, deferred } from "../test-helpers/index.ts";
import { makeDatabase, makeStorage } from "../test-helpers/index.ts";
import { pngImageEngine } from "../test-helpers/png-image-engine.ts";
import { buildFingerprint, fingerprintHash, type Fingerprint } from "./fingerprint.ts";
import { PERSIST_CONCURRENCY } from "./pipeline.ts";
import { rediffBuild } from "./rediff.ts";

const images = pngImageEngine();

const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";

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
  createdAt: T1,
  updatedAt: T1,
} as Project;

const build = {
  id: "f1",
  projectId: "p1",
  gitSha: "sha",
  gitBranch: "feature/x",
  isDefault: false,
  status: "reviewing",
  createdAt: T1,
  updatedAt: T1,
} as Build;

function png(rgb: [number, number, number]): Buffer {
  const image = new PNG({ width: 4, height: 4 });
  for (let i = 0; i < image.data.length; i += 4) {
    image.data[i] = rgb[0];
    image.data[i + 1] = rgb[1];
    image.data[i + 2] = rgb[2];
    image.data[i + 3] = 255;
  }
  return PNG.sync.write(image);
}

const RED: [number, number, number] = [255, 0, 0];
const GREEN: [number, number, number] = [0, 255, 0];

async function setup(snapshot: Record<string, unknown> = {}) {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  await db.insert(db.tables.builds, build);
  await db.insert(db.tables.baselines, {
    id: "bl-main",
    projectId: "p1",
    storyId: "a",
    viewportName: "desktop",
    branch: "main",
    snapshotId: "s0",
    screenshotPath: "baselines/main/a.png",
    createdAt: T1,
    updatedAt: T2,
  });
  objects.set("baselines/main/a.png", png(GREEN));
  objects.set("shots/a.png", png(GREEN));
  await db.insert(db.tables.snapshots, {
    id: "s1",
    projectId: "p1",
    buildId: "f1",
    storyId: "a",
    storyName: "A",
    storyTitle: "T",
    viewportName: "desktop",
    // The columns' defaults, which the fake database does not apply.
    viewportWidth: 1280,
    viewportHeight: 720,
    screenshotPath: "shots/a.png",
    status: "changed",
    baselineId: "bl-main",
    baselineVersion: T1,
    inherited: false,
    createdAt: T1,
    updatedAt: T1,
    ...snapshot,
  });
  return { db, storage, objects };
}

describe("rediffBuild", () => {
  it("clears a stale change once the baseline caught up and records the new baseline", async () => {
    const { db, storage } = await setup();

    const result = await rediffBuild({ db, storage, images }, project, build);

    expect(result).toEqual({ rediffed: 1, statusChanged: 1, missingScreenshots: [] });
    const row = await db.get(db.tables.snapshots, "s1");
    expect(row?.["status"]).toBe("unchanged");
    expect(row?.["diffPassed"]).toBe(true);
    expect(row?.["baselineVersion"]).toBe(T2);
  });

  it("freezes the new reference and removes the previous owned copy after rediff", async () => {
    const old = "p1/builds/f1/comparisons/01ARZ3NDEKTSV4RRFFQ69G5FAV.png";
    const { db, storage, objects } = await setup({ comparisonImagePath: old });
    objects.set(old, Buffer.from("previous"));
    await rediffBuild({ db, storage, images }, project, build);
    const row = await db.get(db.tables.snapshots, "s1");
    expect(row?.["comparisonImagePath"]).not.toBe(old);
    expect(objects.has(old)).toBe(false);
    expect(await storage.read(row?.["comparisonImagePath"] as string)).toEqual(png(GREEN));
    expect(JSON.parse(row?.["comparisonMetadata"] as string)).toMatchObject({
      baselineVersion: T2,
      width: 1280,
      height: 720,
    });
  });

  it("flags a previously unchanged snapshot when the baseline moved away from it", async () => {
    const { db, storage, objects } = await setup({ status: "unchanged" });
    objects.set("baselines/main/a.png", png(RED));

    const result = await rediffBuild({ db, storage, images }, project, build);

    expect(result.statusChanged).toBe(1);
    const row = await db.get(db.tables.snapshots, "s1");
    expect(row?.["status"]).toBe("changed");
    expect(row?.["diffPath"]).toBe("p1/builds/f1/diffs/a/desktop.png");
    expect(objects.has("p1/builds/f1/diffs/a/desktop.png")).toBe(true);
  });

  it("keeps the recorded comparison of an environment migration", async () => {
    const envChange = JSON.stringify({ changed: ["browserVersion"], from: null, to: {} });
    const row = { status: "unchanged", envChange, diffPixels: 16, diffRatio: 1, diffPassed: false };
    const { db, storage } = await setup(row);

    const main = { ...build, gitBranch: "main", isDefault: true };
    const result = await rediffBuild({ db, storage, images }, project, main);

    expect(result.rediffed).toBe(0);
    expect(await db.get(db.tables.snapshots, "s1")).toMatchObject(row);
  });

  it.each([{ status: "approved" }, { status: "rejected" }, { inherited: true }])(
    "leaves decided or inherited snapshots untouched (%o)",
    async (patch) => {
      const { db, storage, objects } = await setup(patch);
      objects.set("baselines/main/a.png", png(RED));

      const result = await rediffBuild({ db, storage, images }, project, build);

      expect(result.rediffed).toBe(0);
      expect((await db.get(db.tables.snapshots, "s1"))?.["baselineVersion"]).toBe(T1);
    },
  );

  it("reports snapshots whose stored screenshot is missing without changing them", async () => {
    const { db, storage, objects } = await setup();
    objects.delete("shots/a.png");

    const result = await rediffBuild({ db, storage, images }, project, build);

    expect(result).toEqual({ rediffed: 0, statusChanged: 0, missingScreenshots: ["s1"] });
    expect((await db.get(db.tables.snapshots, "s1"))?.["status"]).toBe("changed");
  });

  it("keeps a new story new when it still has no baseline, tracked as none", async () => {
    const { db, storage } = await setup({
      storyId: "z",
      status: "new",
      baselineId: null,
      baselineVersion: "none",
    });

    await rediffBuild({ db, storage, images }, project, build);

    const row = await db.get(db.tables.snapshots, "s1");
    expect(row?.["status"]).toBe("new");
    expect(row?.["baselineVersion"]).toBe("none");
  });

  it("diffs a new story that gained a baseline since capture", async () => {
    const { db, storage } = await setup({
      status: "new",
      baselineId: null,
      baselineVersion: "none",
    });

    await rediffBuild({ db, storage, images }, project, build);

    const row = await db.get(db.tables.snapshots, "s1");
    expect(row?.["status"]).toBe("unchanged");
    expect(row?.["baselineId"]).toBe("bl-main");
  });

  it("bounds how many snapshots are diffed at once", async () => {
    const { db, storage, objects } = await setup();
    const count = PERSIST_CONCURRENCY * 4;
    const ids = Array.from({ length: count }, (_unused, index) => `extra-${index}`);
    await Promise.all(
      ids.map(async (id) => {
        objects.set(`baselines/main/${id}.png`, png(GREEN));
        objects.set(`shots/${id}.png`, png(GREEN));
        await db.insert(db.tables.baselines, {
          id: `bl-${id}`,
          projectId: "p1",
          storyId: id,
          viewportName: "desktop",
          branch: "main",
          snapshotId: "s0",
          screenshotPath: `baselines/main/${id}.png`,
          createdAt: T1,
          updatedAt: T2,
        });
        await db.insert(db.tables.snapshots, {
          id,
          projectId: "p1",
          buildId: "f1",
          storyId: id,
          storyName: id,
          storyTitle: "T",
          viewportName: "desktop",
          screenshotPath: `shots/${id}.png`,
          status: "changed",
          baselineId: `bl-${id}`,
          baselineVersion: T1,
          inherited: false,
          createdAt: T1,
          updatedAt: T1,
        });
      }),
    );

    let inFlight = 0;
    let peak = 0;
    const latch = createLatch();
    const full = deferred();
    const read = storage.read.bind(storage);
    storage.read = async (path) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      if (inFlight === PERSIST_CONCURRENCY) full.resolve();
      await latch.wait();
      inFlight -= 1;
      return await read(path);
    };

    const result = rediffBuild({ db, storage, images }, project, build);
    await full.promise;
    expect(inFlight).toBe(PERSIST_CONCURRENCY);
    latch.open();

    expect(await result).toMatchObject({ rediffed: count + 1 });
    expect(peak).toBe(PERSIST_CONCURRENCY);
  });
});

const inBrowser = (browserVersion: string): Fingerprint =>
  buildFingerprint("chromium", { name: "desktop", width: 1280, height: 720 }, { browserVersion });

/** The change a snapshot holds after re-diffs against a baseline in each environment in turn. */
async function rediffedAgainst(
  envChange: string | null,
  ...baselines: (Fingerprint | null)[]
): Promise<{ changed: string[] } | null> {
  const { db, storage } = await setup({
    status: "unchanged",
    envChange,
    infraHash: fingerprintHash(inBrowser("157")),
  });
  for (const fingerprint of baselines) {
    // oxlint-disable no-await-in-loop -- each re-diff starts from what the one before stored
    await db.update(db.tables.baselines, "bl-main", {
      fingerprint: fingerprint && JSON.stringify(fingerprint),
    });
    await rediffBuild({ db, storage, images }, project, build);
    // oxlint-enable no-await-in-loop
  }
  const raw = (await db.get(db.tables.snapshots, "s1"))?.["envChange"];
  return typeof raw === "string" ? (JSON.parse(raw) as { changed: string[] }) : null;
}

describe("rediffBuild: the environment change follows the baseline compared now", () => {
  const mismatch = JSON.stringify({
    changed: ["browserVersion"],
    from: inBrowser("151"),
    to: inBrowser("157"),
  });

  it("ends the mismatch once the default branch migrated to the same environment", async () => {
    expect(await rediffedAgainst(mismatch, inBrowser("157"))).toBeNull();
  });

  it("keeps the mismatch while the baseline is still in the other environment", async () => {
    expect(await rediffedAgainst(mismatch, inBrowser("151"))).toMatchObject({
      changed: ["browserVersion"],
      from: { browserVersion: "151" },
      to: { browserVersion: "157" },
    });
  });

  it("finds the next mismatch: ending one does not forget the capture's environment", async () => {
    expect(await rediffedAgainst(mismatch, inBrowser("157"), inBrowser("160"))).toMatchObject({
      from: { browserVersion: "160" },
      to: { browserVersion: "157" },
    });
  });

  it("treats a baseline without a recorded environment as unknown", async () => {
    expect(await rediffedAgainst(mismatch, null)).toBeNull();
  });

  it("finds no mismatch when the capture's environment was never recorded", async () => {
    expect(await rediffedAgainst(null, inBrowser("151"))).toBeNull();
    expect(await rediffedAgainst("not json", inBrowser("151"))).toBeNull();
  });
});

describe("rediffBuild: a default-branch build that did not migrate", () => {
  const main = { ...build, gitBranch: "main", isDefault: true };

  /** Captured in 157; a later build has since moved the baseline to 160, or removed it. */
  async function rediffedMain(envChange: string | null, baseline: "moved" | "removed") {
    const { db, storage } = await setup({
      status: "unchanged",
      envChange,
      infraHash: fingerprintHash(inBrowser("157")),
      comparisonMetadata: JSON.stringify({
        version: 1,
        baselineId: "bl-main",
        baselineVersion: T1,
        branch: "main",
        defaultBranch: true,
        sourceBuildId: null,
        sourceSnapshotId: null,
        imageSha256: "0".repeat(64),
        baselineFingerprint: JSON.stringify(inBrowser("157")),
        captureFingerprint: JSON.stringify(inBrowser("157")),
        mode: null,
        target: "chromium",
        width: 1280,
        height: 720,
      }),
    });
    await (baseline === "moved"
      ? db.update(db.tables.baselines, "bl-main", { fingerprint: JSON.stringify(inBrowser("160")) })
      : db.remove(db.tables.baselines, "bl-main"));
    const { rediffed } = await rediffBuild({ db, storage, images }, project, main);
    const row = await db.get(db.tables.snapshots, "s1");
    const counts = await migratedCounts(db, [main]);
    return { rediffed, envChange: row?.["envChange"], migrated: counts.get(main.id) ?? 0 };
  }

  it("is not reported as a migration after a later build moved the baselines", async () => {
    expect(await rediffedMain(null, "moved")).toEqual({
      rediffed: 1,
      envChange: null,
      migrated: 0,
    });
  });

  it("keeps what its capture recorded, with or without a baseline", async () => {
    const unknown = JSON.stringify({ changed: [], unknown: ["fontsHash"], from: null, to: {} });
    for (const baseline of ["moved", "removed"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- two separate databases
      expect(await rediffedMain(unknown, baseline)).toMatchObject({
        envChange: unknown,
        migrated: 0,
      });
    }
  });
});
