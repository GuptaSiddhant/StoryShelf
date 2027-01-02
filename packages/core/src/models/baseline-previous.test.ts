import { describe, expect, it } from "vitest";
import type { Baseline } from "../schema/baseline.ts";
import { makeDatabase, makeStorage } from "../test-helpers/fake-adapters.ts";
import { BASELINE_ROW_DEFAULTS } from "../test-helpers/row-defaults.ts";
import { isContentPath } from "../utils/paths.ts";
import { previousBaselineOf, previousSlotOf } from "./baseline-previous.ts";
import { BaselineModel } from "./baseline.ts";

const AT = "2026-01-02T00:00:00.000Z";
const row: Baseline = {
  ...BASELINE_ROW_DEFAULTS,
  id: "bl",
  projectId: "p",
  storyId: "s",
  viewportName: "desktop",
  branch: "main",
  snapshotId: null,
  screenshotPath: "p/content/a.png",
  infraHash: null,
  fingerprint: null,
  createdAt: AT,
  updatedAt: AT,
};

describe("previousBaselineOf", () => {
  it("is null for a baseline no migration moved", () => {
    expect(previousBaselineOf(row)).toBeNull();
  });

  it("reads back what the slot kept, and leaves what was unknown unknown", () => {
    const kept = previousSlotOf(row, "p/content/a.png", AT);
    expect(previousBaselineOf({ ...row, ...kept })).toEqual({
      screenshotPath: "p/content/a.png",
      fingerprint: null,
      snapshotId: null,
      sourceBuildId: null,
      migratedAt: AT,
    });
  });
});

/** An in-memory database with a pass-through lifecycle, holding one legacy per-branch baseline. */
async function legacyWorld(lifecycle: boolean) {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  const legacy = "p/baselines/main/s/desktop.png";
  objects.set(legacy, Buffer.from("old"));
  objects.set("p/content/new.png", Buffer.from("new"));
  await db.insert(db.tables.baselines, {
    ...row,
    browser: "chromium",
    screenshotPath: legacy,
    fingerprint: "old",
  });
  if (lifecycle) {
    Object.assign(db, {
      buildReferenceLifecycle: {
        referenceGeneration: async () => 0,
        replaceFencedReferences: async (
          _owner: unknown,
          generation: number,
          _ids: unknown,
          write: (tx: typeof db) => Promise<unknown>,
        ) => ({ result: await write(db), generation: generation + 1 }),
      },
    });
  }
  const migrate = async (): Promise<Baseline> =>
    await new BaselineModel(db, db.tables, storage).upsert(
      "p",
      "s",
      "desktop",
      "main",
      "snap",
      "p/content/new.png",
      "h",
      { fingerprint: "new", keepPreviousWhen: () => true },
    );
  return { db, migrate, objects, legacy };
}

describe("BaselineModel.upsert with keepPreviousWhen", () => {
  it("keeps a legacy per-branch image as a shared content copy the sweep can release", async () => {
    const { migrate, objects, legacy } = await legacyWorld(true);
    const previous = previousBaselineOf(await migrate());
    const path = previous?.screenshotPath ?? "";
    expect(path).not.toBe(legacy);
    expect(isContentPath("p", path)).toBe(true);
    expect(objects.get(path)?.toString()).toBe("old");
    expect([...objects.keys()].filter((key) => key.includes(".claims"))).toEqual([]);
  });

  it("keeps nothing without the lifecycle capability: the previous image is unavailable", async () => {
    const { migrate } = await legacyWorld(false);
    const moved = await migrate();
    expect(moved.screenshotPath).toBe("p/content/new.png");
    expect(previousBaselineOf(moved)).toBeNull();
  });
});

describe("BaselineModel.upsert and the replaced image's environment (#1711)", () => {
  it.each([
    ["without", false],
    ["with", true],
  ])("never keeps it, %s the reference lifecycle", async (_kind, lifecycle) => {
    const { migrate } = await legacyWorld(lifecycle);
    const moved = await migrate();
    expect(moved).toMatchObject({ infraHash: "h", fingerprint: "new" });
  });

  it.each([
    ["without", false],
    ["with", true],
  ])("stores what is not given as unknown, %s the reference lifecycle", async (_kind, fenced) => {
    const { db, migrate, objects } = await legacyWorld(fenced);
    await migrate();
    objects.set("p/content/next.png", Buffer.from("next"));
    const storage = makeStorage().storage;
    const after = await new BaselineModel(db, db.tables, storage).upsert(
      "p",
      "s",
      "desktop",
      "main",
      "snap2",
      "p/content/next.png",
    );
    expect(after).toMatchObject({ snapshotId: "snap2", infraHash: null, fingerprint: null });
  });
});
