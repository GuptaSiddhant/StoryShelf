import { createShelfLogger } from "@storyshelf/core/logger";
import { migratedCounts, recentMigrations } from "@storyshelf/core/models";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSqliteDatabase } from "./index.ts";
import { schema } from "./schema/index.ts";

const NOW = new Date("2027-01-20T00:00:00.000Z");
const RECENT = "2027-01-18T00:00:00.000Z";
const OLD = "2026-12-01T00:00:00.000Z";
const CHANGED = '{"changed":["browserVersion"],"from":null,"to":{}}';
const UNKNOWN_ONLY = '{"changed":[],"unknown":["fontsHash"],"from":null,"to":{}}';

const db = createSqliteDatabase(":memory:");

async function build(id: string, projectId: string, isDefault: boolean, createdAt = RECENT) {
  await db.insert(schema.builds, {
    id,
    projectId,
    gitSha: id,
    gitBranch: isDefault ? "main" : "feature/x",
    isDefault,
    status: "approved",
    createdAt,
    updatedAt: createdAt,
  });
}

async function snapshots(buildId: string, projectId: string, changes: (string | null)[]) {
  for (const [index, envChange] of changes.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- seeded in order
    await db.insert(schema.snapshots, {
      id: `${buildId}-${index}`,
      projectId,
      buildId,
      storyId: `story-${index}`,
      storyName: "S",
      storyTitle: "T",
      screenshotPath: "x",
      status: "unchanged",
      envChange,
      createdAt: RECENT,
      updatedAt: RECENT,
    });
  }
}

beforeEach(async () => {
  await db.lifecycle?.setup({
    config: {},
    logger: createShelfLogger({ level: "silent" }),
  });
  for (const id of ["p", "q"]) {
    // oxlint-disable-next-line no-await-in-loop -- seeded in order
    await db.insert(schema.projects, {
      id,
      name: id,
      slug: id,
      createdAt: RECENT,
      updatedAt: RECENT,
    });
  }
  await build("p-old", "p", true, OLD);
  await build("p-1", "p", true);
  await build("p-2", "p", true, "2027-01-19T00:00:00.000Z");
  await build("p-feature", "p", false);
  await build("q-1", "q", true);
  await snapshots("p-old", "p", [CHANGED]);
  await snapshots("p-1", "p", [CHANGED, CHANGED, null, UNKNOWN_ONLY]);
  await snapshots("p-2", "p", [CHANGED]);
  await snapshots("p-feature", "p", [CHANGED]);
  await snapshots("q-1", "q", [null, UNKNOWN_ONLY]);
});

afterEach(async () => {
  await db.lifecycle?.teardown();
});

describe("environment migration counts", () => {
  it("counts known changes on default-branch builds only", async () => {
    const counts = await migratedCounts(db, [
      { id: "p-1", isDefault: true },
      { id: "p-feature", isDefault: false },
      { id: "q-1", isDefault: true },
    ]);
    expect([...counts]).toEqual([["p-1", 2]]);

    expect(await migratedCounts(db, [])).toEqual(new Map());
    expect(await recentMigrations(db, NOW)).toEqual([
      { projectId: "p", snapshots: 3, builds: 2, latestBuildId: "p-2" },
    ]);
  });
});
