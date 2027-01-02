import { describe, expect, it } from "vitest";
import { makeDatabase } from "../test-helpers/index.ts";
import {
  MIGRATION_NOTICE_DAYS,
  migratedCounts,
  recentMigrations,
} from "./environment-migration.ts";
import { BuildModel, ProjectModel, SnapshotModel } from "./index.ts";

const MIGRATED = JSON.stringify({ changed: ["browserVersion"], from: null, to: {} });
const PARTLY_UNKNOWN = JSON.stringify({ changed: [], unknown: ["fontsHash"], from: null, to: {} });

describe("environment migration counts", () => {
  it("counts known changes of default-branch builds, and sums recent ones by project", async () => {
    const { db } = makeDatabase();
    const project = await new ProjectModel(db).create({ name: "Web", gitRepository: "owner/repo" });
    const builds = new BuildModel(db);
    const snapshots = new SnapshotModel(db);
    const main = await builds.create(project.id, {
      gitBranch: "main",
      gitSha: "a",
      isDefault: true,
    });
    const feature = await builds.create(project.id, {
      gitBranch: "feat/x",
      gitSha: "b",
    });
    for (const build of [main, feature]) {
      for (const [index, envChange] of [MIGRATED, MIGRATED, PARTLY_UNKNOWN, null].entries()) {
        // oxlint-disable-next-line no-await-in-loop -- seeded in order
        const snapshot = await snapshots.create(project.id, build.id, {
          storyId: `story-${index}`,
          storyName: "S",
          storyTitle: "T",
          screenshotPath: `${index}.png`,
          viewportName: "desktop",
          viewportWidth: 1280,
          viewportHeight: 720,
        });
        // oxlint-disable-next-line no-await-in-loop -- seeded in order
        await snapshots.update(snapshot.id, { envChange });
      }
    }

    expect(await migratedCounts(db, [main, feature])).toEqual(new Map([[main.id, 2]]));
    expect(await recentMigrations(db)).toEqual([
      { projectId: project.id, snapshots: 2, builds: 1, latestBuildId: main.id },
    ]);
    const later = new Date(Date.now() + (MIGRATION_NOTICE_DAYS + 1) * 86_400_000);
    expect(await recentMigrations(db, later)).toEqual([]);
  });
});
