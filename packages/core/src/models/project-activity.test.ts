import { describe, expect, it } from "vitest";
import { createTestBuild, createTestProject } from "../test-helpers/create-project.ts";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { CaptureAttemptModel } from "./capture-attempt.ts";
import { medianOf, ProjectActivityModel, staleBranchesOf } from "./project-activity.ts";
import { SnapshotModel } from "./snapshot.ts";

const snap = (storyId: string) => ({
  storyId,
  storyName: "Primary",
  storyTitle: `UI/${storyId}`,
  storyImportPath: `src/${storyId}.stories.tsx`,
  viewportName: "desktop",
  viewportWidth: 1280,
  viewportHeight: 720,
  screenshotPath: `s/${storyId}.png`,
});

describe("pure helpers", () => {
  it("takes the median", () => {
    expect(medianOf([])).toBeNull();
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([1, 2, 3, 4])).toBe(3);
  });

  it("finds branches whose newest baseline is older than 30 days", () => {
    const now = new Date("2026-12-05T00:00:00Z");
    const rows = [
      { branch: "main", updatedAt: "2026-01-01T00:00:00Z" },
      { branch: "old", updatedAt: "2026-10-01T00:00:00Z" },
      { branch: "old", updatedAt: "2026-10-02T00:00:00Z" },
      { branch: "fresh", updatedAt: "2026-12-01T00:00:00Z" },
    ];
    expect(staleBranchesOf(rows, "main", now)).toEqual([
      { branch: "old", newestAt: "2026-10-02T00:00:00Z", baselines: 2 },
    ]);
  });
});

describe("ProjectActivityModel", () => {
  it("reports capture time of default-branch builds from their last attempt", async () => {
    const { db } = makeDatabase();
    const project = await createTestProject(db, db.tables);
    const build = await createTestBuild(db, db.tables, project.id);
    const attempts = new CaptureAttemptModel(db);
    const attempt = await attempts.startAttempt(project.id, build.id);
    await db.update(db.tables.captureAttempts, attempt.id, {
      startedAt: "2026-12-01T00:00:00.000Z",
      finishedAt: "2026-12-01T00:00:04.000Z",
    });
    const trend = await new ProjectActivityModel(db).captureTrend(project.id, "main");
    expect(trend.points).toHaveLength(1);
    expect(trend).toMatchObject({ medianMs: 4000, latestMs: 4000 });
  });

  it("is empty with no attempts", async () => {
    const { db } = makeDatabase();
    const project = await createTestProject(db, db.tables);
    expect(await new ProjectActivityModel(db).captureTrend(project.id, "main")).toEqual({
      points: [],
      medianMs: null,
      latestMs: null,
    });
  });

  it("ranks stories by builds in which they changed or were unstable", async () => {
    const { db } = makeDatabase();
    const project = await createTestProject(db, db.tables);
    const snapshots = new SnapshotModel(db);
    const addBuild = async (sha: string): Promise<void> => {
      const build = await createTestBuild(db, db.tables, project.id, { gitSha: sha });
      const flaky = await snapshots.create(project.id, build.id, snap("Flaky"));
      await snapshots.update(flaky.id, { status: "changed" });
      const calm = await snapshots.create(project.id, build.id, snap("Calm"));
      await snapshots.update(calm.id, { status: "unchanged" });
    };
    await addBuild("a");
    await addBuild("b");
    const stories = await new ProjectActivityModel(db).unstableStories(project.id);
    expect(stories).toEqual([
      {
        storyId: "Flaky",
        title: "UI/Flaky",
        name: "Primary",
        importPath: "src/Flaky.stories.tsx",
        count: 2,
      },
    ]);
  });

  it("lists stories of the newest default build that have no default baseline", async () => {
    const { db } = makeDatabase();
    const project = await createTestProject(db, db.tables);
    const build = await createTestBuild(db, db.tables, project.id);
    await db.update(db.tables.builds, build.id, { snapshotCount: 2 });
    const snapshots = new SnapshotModel(db);
    await snapshots.create(project.id, build.id, snap("Covered"));
    await snapshots.create(project.id, build.id, snap("Bare"));
    const now = new Date().toISOString();
    await db.insert(db.tables.baselines, {
      id: "bl1",
      projectId: project.id,
      storyId: "Covered",
      viewportName: "desktop",
      branch: "main",
      snapshotId: null,
      screenshotPath: "b.png",
      infraHash: null,
      fingerprint: null,
      createdAt: now,
      updatedAt: now,
    });
    const coverage = await new ProjectActivityModel(db).baselineCoverage(project.id, "main");
    expect(coverage.stories).toBe(2);
    expect(coverage.uncovered.map((row) => row.storyId)).toEqual(["Bare"]);
    expect(coverage.staleBranches).toEqual([]);
  });
});
