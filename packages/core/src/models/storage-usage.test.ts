import { describe, expect, it } from "vitest";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { SiteSettingsModel } from "./site-settings.ts";
import {
  lastPurgeRun,
  LAST_PURGE_KEY,
  projectRowCounts,
  projectStorageRows,
  recordPurgeRun,
  storageTotals,
  sumStorage,
} from "./storage-usage.ts";

const projects = [
  { id: "a", name: "Alpha", slug: "alpha" },
  { id: "b", name: "Beta", slug: "beta" },
];

describe("projectStorageRows", () => {
  it("is unmeasured and zero without the lifecycle capability", async () => {
    const { db } = makeDatabase();
    const { measured, rows } = await projectStorageRows(db, projects);
    expect(measured).toBe(db.buildReferenceLifecycle !== undefined);
    expect(rows.map((row) => row.name)).toEqual(["Alpha", "Beta"]);
  });

  it("sorts heaviest first and sums", async () => {
    const { db } = makeDatabase();
    const usage: Record<string, { bytes: number; blobs: number; unsized: number }> = {
      a: { bytes: 10, blobs: 1, unsized: 0 },
      b: { bytes: 500, blobs: 2, unsized: 3 },
    };
    const withCapability = {
      ...db,
      buildReferenceLifecycle: { contentUsage: async (id: string) => usage[id]! },
    } as never;
    const { measured, rows } = await projectStorageRows(withCapability, projects);
    expect(measured).toBe(true);
    expect(rows.map((row) => row.name)).toEqual(["Beta", "Alpha"]);
    expect(sumStorage(rows)).toEqual({ bytes: 510, blobs: 3, unsized: 3 });
  });
});

describe("row counts", () => {
  it("counts an empty database as zeros", async () => {
    const { db } = makeDatabase();
    expect(await projectRowCounts(db, "a")).toEqual({ builds: 0, snapshots: 0, baselines: 0 });
    expect(await storageTotals(db)).toEqual({
      builds: 0,
      snapshots: 0,
      baselines: 0,
      deleting: 0,
    });
  });
});

describe("last purge run", () => {
  it("round-trips and ignores a corrupt value", async () => {
    const { db } = makeDatabase();
    expect(await lastPurgeRun(db)).toBeNull();
    await recordPurgeRun(db, { trigger: "manual", removedBuilds: 3 }, new Date(0));
    expect(await lastPurgeRun(db)).toEqual({
      at: "1970-01-01T00:00:00.000Z",
      trigger: "manual",
      removedBuilds: 3,
    });
    await new SiteSettingsModel(db).set(LAST_PURGE_KEY, "{nope");
    expect(await lastPurgeRun(db)).toBeNull();
    await new SiteSettingsModel(db).set(LAST_PURGE_KEY, JSON.stringify({ at: 1 }));
    expect(await lastPurgeRun(db)).toBeNull();
  });
});
