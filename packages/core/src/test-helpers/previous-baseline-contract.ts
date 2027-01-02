/**
 * Shared conformance tests for the previous image a baseline keeps across an environment migration
 * (ADR 0038, ADR 0039): the swap is one fenced transaction, racing migrations and purges never lose
 * the valid baseline or the image it replaced, and the screenshot sweep honours the slot. `first`
 * and `second` must be adapters with the lifecycle capability, each on its own connection.
 */
import { describe, expect, it } from "vitest";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { previousBaselineOf } from "../models/baseline-previous.ts";
import { BaselinePromotionRefused } from "../models/baseline-promotion-refused.ts";
import { BaselineModel } from "../models/baseline.ts";
import { SWEEP_GRACE_MS, sweepScreenshotContent } from "../retention/screenshot-sweep.ts";
import type { Baseline } from "../schema/baseline.ts";
import { storeScreenshot } from "../utils/screenshot-store.ts";
import { ulid } from "../utils/ulid.ts";
import { makeStorage } from "./fake-storage.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const STORY = "button--primary";

export interface PreviousBaselineFixture {
  first: DatabaseAdapter;
  second: DatabaseAdapter;
}

/** Opens the two adapters for one case and closes them afterwards. */
export type PreviousBaselineRunner = (
  use: (fixture: PreviousBaselineFixture) => Promise<void>,
) => Promise<void>;

interface Capture {
  buildId: string;
  snapshotId: string;
  path: string;
  /** The environment the capture ran in, as stored. */
  environment: string;
}

/** A project whose baseline was captured in environment `old`, and captures of later builds. */
async function seed({ first }: PreviousBaselineFixture) {
  const projectId = ulid();
  const { storage, objects } = makeStorage();
  await first.insert(first.tables.projects, {
    id: projectId,
    name: "P",
    slug: projectId.toLowerCase(),
    createdAt: NOW,
    updatedAt: NOW,
  });
  const capture = async (pixels: string, environment: string): Promise<Capture> => {
    const [buildId, snapshotId] = [ulid(), ulid()];
    const path = await storeScreenshot(storage, projectId, Buffer.from(pixels));
    await first.insert(first.tables.builds, {
      id: buildId,
      projectId,
      gitSha: buildId,
      gitBranch: "main",
      status: "approved",
      createdAt: NOW,
      updatedAt: NOW,
    });
    await first.insert(first.tables.snapshots, {
      id: snapshotId,
      projectId,
      buildId,
      storyId: STORY,
      storyName: "Primary",
      storyTitle: "Button",
      viewportName: "desktop",
      browser: "chromium",
      screenshotPath: path,
      status: "approved",
      createdAt: NOW,
      updatedAt: NOW,
    });
    return { buildId, snapshotId, path, environment };
  };
  /** Promote a capture as the default branch does; `migrates` asks to keep the replaced image. */
  const promote = async (
    db: DatabaseAdapter,
    from: Capture,
    migrates: boolean,
    stale = false,
  ): Promise<Baseline> =>
    await new BaselineModel(db, db.tables, storage).upsert(
      projectId,
      STORY,
      "desktop",
      "main",
      from.snapshotId,
      from.path,
      from.environment,
      {
        fingerprint: from.environment,
        ...(migrates
          ? { keepPreviousWhen: (row: Baseline) => row.fingerprint !== from.environment }
          : {}),
        ...(stale ? { capturingBuild: { id: from.buildId, generation: 99 } } : {}),
      },
    );
  const current = async (): Promise<Baseline> => {
    const row = await new BaselineModel(first).getFor(projectId, STORY, "desktop", "main");
    if (!row) throw new Error("the baseline is gone");
    return row;
  };
  const old = await capture("old pixels", "old");
  await promote(first, old, false);
  return { projectId, storage, objects, capture, promote, current, old };
}

type Seeded = Awaited<ReturnType<typeof seed>>;

/** Remove a build's snapshot rows, as its purge does, so only baselines name its screenshot. */
async function forgetSnapshot(db: DatabaseAdapter, capture: Capture): Promise<void> {
  await db.remove(db.tables.snapshots, capture.snapshotId);
}

async function sweepTwice(db: DatabaseAdapter, seeded: Seeded, from: number): Promise<number> {
  const deps = { db, storage: seeded.storage, tables: db.tables };
  await sweepScreenshotContent(deps, seeded.projectId, { now: from });
  const due = { now: from + 2 * SWEEP_GRACE_MS };
  return (await sweepScreenshotContent(deps, seeded.projectId, due)).removed;
}

/** Drop the case's baselines and their pins: a shared database's other suites count them. */
async function cleanUp(fixture: PreviousBaselineFixture, seeded: Seeded): Promise<void> {
  const model = new BaselineModel(fixture.first, fixture.first.tables, seeded.storage);
  await model.removeForBranch(seeded.projectId, "main");
}

type Case = (fixture: PreviousBaselineFixture, seeded: Seeded) => Promise<void>;

/** Run one case on a project of its own. */
async function withSeed(run: PreviousBaselineRunner, use: Case): Promise<void> {
  await run(async (fixture) => {
    const seeded = await seed(fixture);
    try {
      await use(fixture, seeded);
    } finally {
      await cleanUp(fixture, seeded);
    }
  });
}

/** Run the previous-baseline contract; every case seeds a project of its own. */
export function previousBaselineContractSuite(label: string, run: PreviousBaselineRunner): void {
  describe(`previous baseline contract: ${label}`, () => {
    swapCases(run);
    raceCases(run);
    sweepCases(run);
  });
}

function swapCases(run: PreviousBaselineRunner): void {
  it("records an unknown environment as unknown, never the replaced image's", async () => {
    await withSeed(run, async (fixture, seeded) => {
      const next = await seeded.capture("new pixels", "new");
      await new BaselineModel(fixture.first, fixture.first.tables, seeded.storage).upsert(
        seeded.projectId,
        STORY,
        "desktop",
        "main",
        next.snapshotId,
        next.path,
      );
      expect(await seeded.current()).toMatchObject({
        screenshotPath: next.path,
        infraHash: null,
        fingerprint: null,
      });
    });
  });

  it("keeps the replaced image, its environment and its source, without pinning that build", async () => {
    await withSeed(run, async (fixture, seeded) => {
      const next = await seeded.capture("new pixels", "new");
      const moved = await seeded.promote(fixture.first, next, true);
      const row = await seeded.current();
      expect(row).toMatchObject({ screenshotPath: next.path, sourceBuildId: next.buildId });
      expect(previousBaselineOf(row)).toEqual({
        screenshotPath: seeded.old.path,
        fingerprint: "old",
        snapshotId: seeded.old.snapshotId,
        sourceBuildId: seeded.old.buildId,
        migratedAt: moved.updatedAt,
      });
      const lifecycle = fixture.second.buildReferenceLifecycle;
      expect(await lifecycle?.claimDeletion(seeded.projectId, seeded.old.buildId)).toBe("claimed");
      expect(await lifecycle?.claimDeletion(seeded.projectId, next.buildId)).toBe("protected");
    });
  });

  it("leaves the slot alone on an ordinary replacement and moves it on the next migration", async () => {
    await withSeed(run, async (fixture, seeded) => {
      await seeded.promote(fixture.first, await seeded.capture("b", "new"), true);
      const change = await seeded.capture("c", "new");
      await seeded.promote(fixture.first, change, false);
      expect(previousBaselineOf(await seeded.current())?.screenshotPath).toBe(seeded.old.path);
      await seeded.promote(fixture.first, await seeded.capture("d", "newer"), true);
      expect(previousBaselineOf(await seeded.current())).toMatchObject({
        screenshotPath: change.path,
        fingerprint: "new",
      });
    });
  });

  it("changes neither the baseline nor the slot when the migration is refused", async () => {
    await withSeed(run, async (fixture, seeded) => {
      const before = await seeded.current();
      const next = await seeded.capture("new pixels", "new");
      await expect(seeded.promote(fixture.first, next, true, true)).rejects.toBeInstanceOf(
        BaselinePromotionRefused,
      );
      expect(await seeded.current()).toEqual(before);
    });
  });
}

function raceCases(run: PreviousBaselineRunner): void {
  it("keeps the original image when two builds migrate one baseline, racing or in turn", async () => {
    await withSeed(run, async (fixture, seeded) => {
      const [one, two] = [await seeded.capture("1", "new"), await seeded.capture("2", "new")];
      const outcomes = await Promise.allSettled([
        seeded.promote(fixture.first, one, true),
        seeded.promote(fixture.second, two, true),
      ]);
      expect(outcomes.some((outcome) => outcome.status === "fulfilled")).toBe(true);
      const raced = await seeded.current();
      expect([one.path, two.path]).toContain(raced.screenshotPath);
      expect(previousBaselineOf(raced)?.screenshotPath).toBe(seeded.old.path);
      // A third build that had read the baseline before the migration arrives after it.
      await seeded.promote(fixture.second, await seeded.capture("3", "new"), true);
      expect(previousBaselineOf(await seeded.current())?.screenshotPath).toBe(seeded.old.path);
    });
  });

  it("ends a migration racing the purge of its own build in exactly one outcome", async () => {
    await withSeed(run, async (fixture, seeded) => {
      const next = await seeded.capture("new pixels", "new");
      const [migration, claim] = await Promise.allSettled([
        seeded.promote(fixture.first, next, true),
        fixture.second.buildReferenceLifecycle?.claimDeletion(seeded.projectId, next.buildId),
      ]);
      if (claim.status !== "fulfilled") throw new Error("the claim failed");
      const row = await seeded.current();
      if (migration.status === "fulfilled") {
        expect(claim.value).toBe("protected");
        expect(previousBaselineOf(row)?.screenshotPath).toBe(seeded.old.path);
      } else {
        expect(claim.value).toBe("claimed");
        expect(row.screenshotPath).toBe(seeded.old.path);
        expect(previousBaselineOf(row)).toBeNull();
      }
    });
  });
}

function sweepCases(run: PreviousBaselineRunner): void {
  it("sweeps a previous image only once its slot let go of it", async () => {
    await withSeed(run, async (fixture, seeded) => {
      const db = fixture.second;
      const next = await seeded.capture("new pixels", "new");
      await seeded.promote(fixture.first, next, true);
      await forgetSnapshot(db, seeded.old);
      expect(await sweepTwice(db, seeded, 1)).toBe(0);
      expect(seeded.objects.has(seeded.old.path)).toBe(true);

      const later = await seeded.capture("newer pixels", "newer");
      await seeded.promote(fixture.first, later, true);
      await forgetSnapshot(db, next);
      expect(await sweepTwice(db, seeded, 1)).toBe(1);
      expect(seeded.objects.has(seeded.old.path)).toBe(false);
      expect(seeded.objects.has(next.path)).toBe(true);
    });
  });

  it("releases the previous image with the baseline", async () => {
    await withSeed(run, async (fixture, seeded) => {
      const db = fixture.second;
      const next = await seeded.capture("new pixels", "new");
      await seeded.promote(fixture.first, next, true);
      await forgetSnapshot(db, seeded.old);
      await forgetSnapshot(db, next);
      const model = new BaselineModel(db, db.tables, seeded.storage);
      expect(await model.removeForBranch(seeded.projectId, "main")).toBe(1);
      expect(await sweepTwice(db, seeded, 1)).toBe(2);
    });
  });
}
