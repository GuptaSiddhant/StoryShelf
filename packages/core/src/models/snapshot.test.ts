import { describe, expect, it } from "vitest";
import type { Build } from "../schema/build.ts";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { SnapshotModel } from "./snapshot.ts";

/** A snapshot row for the timing cases, with the duration the renderer reported (or none). */
function timedRow(storyId: string, viewportName: string, durationMs: number | null) {
  return {
    storyId,
    storyName: storyId,
    storyTitle: storyId,
    storyImportPath: "",
    viewportName,
    viewportWidth: 1280,
    viewportHeight: 720,
    screenshotPath: `/${storyId}-${viewportName}.png`,
    durationMs,
  };
}

describe("SnapshotModel", () => {
  it("creates a snapshot for a build", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const snapshot = await model.create("p1", "b1", {
      storyId: "a",
      storyName: "A",
      storyTitle: "Component A",
      storyImportPath: "./A.stories.tsx",
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 720,
      screenshotPath: "/path/to/screenshot.png",
    });
    expect(snapshot.id).toBeDefined();
    expect(snapshot.storyId).toBe("a");
    expect(snapshot.storyName).toBe("A");
    expect(snapshot.viewportName).toBe("desktop");
    expect(snapshot.status).toBe("pending");
  });

  it("sums each story's recorded durations for a build", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    await model.create("p1", "b1", timedRow("a", "desktop", 300));
    await model.create("p1", "b1", timedRow("a", "mobile", 200));
    await model.create("p1", "b1", timedRow("b", "desktop", 50));
    // Untimed rows (an inherited snapshot, or a runner that reports none) are left out entirely.
    await model.create("p1", "b1", timedRow("c", "desktop", null));
    await model.create("p1", "b2", timedRow("a", "desktop", 999));

    const timings = await model.durationsByStory("b1");

    expect(Object.fromEntries(timings)).toEqual({ a: 500, b: 50 });
    expect(timings.has("c")).toBe(false);
  });

  it("lists snapshots by build", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    await model.create("p1", "b1", {
      storyId: "a",
      storyName: "A",
      storyTitle: "A",
      storyImportPath: "",
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 720,
      screenshotPath: "/path/a.png",
    });
    await model.create("p1", "b1", {
      storyId: "b",
      storyName: "B",
      storyTitle: "B",
      storyImportPath: "",
      viewportName: "mobile",
      viewportWidth: 320,
      viewportHeight: 480,
      screenshotPath: "/path/b.png",
    });

    const rows = await model.listByBuild("b1");
    expect(rows).toHaveLength(2);
    expect(rows.map((s) => s.storyName)).toContain("A");
    expect(rows.map((s) => s.storyName)).toContain("B");
  });

  it("gets a snapshot by id", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const snapshot = await model.create("p1", "b1", {
      storyId: "a",
      storyName: "A",
      storyTitle: "A",
      storyImportPath: "",
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 720,
      screenshotPath: "/path/a.png",
    });
    const fetched = await model.get(snapshot.id);
    expect(fetched?.id).toBe(snapshot.id);
    expect(fetched?.storyName).toBe("A");
  });

  it("upplies snapshot status", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const snapshot = await model.create("p1", "b1", {
      storyId: "a",
      storyName: "A",
      storyTitle: "A",
      storyImportPath: "",
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 720,
      screenshotPath: "/path/a.png",
    });
    const updated = await model.setStatus(snapshot.id, "approved" as const);
    expect(updated.status).toBe("approved");
  });

  it("records reviewer decision", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const snapshot = await model.create("p1", "b1", {
      storyId: "a",
      storyName: "A",
      storyTitle: "A",
      storyImportPath: "",
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 720,
      screenshotPath: "/path/a.png",
    });
    const updated = await model.review(snapshot.id, "approved" as const, "user-1");
    expect(updated.status).toBe("approved");
    expect(updated.reviewedBy).toBe("user-1");
  });

  it("removes snapshot indirectly via build cascade", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const snap = await model.create("p1", "b1", {
      storyId: "a",
      storyName: "A",
      storyTitle: "A",
      storyImportPath: "",
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 720,
      screenshotPath: "/path/a.png",
    });
    expect(snap.id).toBeDefined();
  });
});

describe("SnapshotModel.listByImportPath", () => {
  it("matches both ./ and bare spellings within one project", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db);
    const base = {
      storyName: "x",
      storyTitle: "T",
      viewportName: "desktop",
      viewportWidth: 1,
      viewportHeight: 1,
      screenshotPath: "p",
    };
    await model.create("p1", "b1", {
      ...base,
      storyId: "a",
      storyImportPath: "./src/A.stories.tsx",
    });
    await model.create("p1", "b2", { ...base, storyId: "a", storyImportPath: "src/A.stories.tsx" });
    await model.create("p1", "b2", {
      ...base,
      storyId: "b",
      storyImportPath: "./src/B.stories.tsx",
    });
    await model.create("p2", "b3", {
      ...base,
      storyId: "a",
      storyImportPath: "./src/A.stories.tsx",
    });
    const found = await model.listByImportPath("p1", "./src/A.stories.tsx");
    expect(new Set(found.map((snap) => snap.buildId))).toEqual(new Set(["b1", "b2"]));
    expect(await model.listByImportPath("p1", "src/A.stories.tsx")).toHaveLength(2);
    expect(await model.listByImportPath("p1", "nope.tsx")).toEqual([]);
  });

  it("removes only the rendered rows of the (story, engine) pairs a shard rewrites", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const row = (storyId: string, browser: string, inherited: boolean) =>
      // A story inherited at one viewport and rendered at another: one row per key, as the index says.
      model.create("p1", "b1", {
        ...timedRow(storyId, inherited ? "mobile" : "desktop", null),
        browser,
        inherited,
      });
    await row("a", "chromium", true);
    await row("a", "firefox", false);
    await row("a", "chromium", false);
    await row("b", "firefox", false);
    await model.create("p1", "b2", { ...timedRow("a", "desktop", null), browser: "firefox" });

    const removed = await model.removeRendered("b1", [
      { browser: "firefox", storyIds: new Set(["a"]) },
    ]);

    expect(removed).toBe(1);
    const left = (await model.listByBuild("b1")).map(
      (s) => `${s.storyId}:${s.browser}:${s.inherited}`,
    );
    expect(left).toHaveLength(3);
    expect(new Set(left)).toEqual(
      new Set(["a:chromium:false", "a:chromium:true", "b:firefox:false"]),
    );
    expect(await model.listByBuild("b2")).toHaveLength(1);
    expect(await model.removeForBuild("b1")).toBe(3);
    expect(await model.listByBuild("b1")).toEqual([]);
  });

  it("lists a build's snapshots without their axe findings", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const row = await model.create("p1", "b1", timedRow("a", "desktop", 5));
    await model.update(row.id, { a11yViolations: JSON.stringify(["rule (serious): help"]) });
    const [summary] = await model.listByBuildSummary("b1");
    expect(summary?.id).toBe(row.id);
    expect(summary?.storyId).toBe("a");
    expect(summary).not.toHaveProperty("a11yViolations");
    expect((await model.listByBuild("b1"))[0]?.a11yViolations).toContain("serious");
  });

  it("lists only the picked columns, or everything but the omitted ones", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const row = await model.create("p1", "b1", timedRow("a", "desktop", 5));
    await model.update(row.id, {
      a11yViolations: JSON.stringify(["rule (serious): help"]),
      comparisonMetadata: "{}",
    });
    const [picked] = await model.listByBuildPick("b1", ["status", "storyName"]);
    expect(new Set(Object.keys(picked ?? {}))).toEqual(new Set(["id", "status", "storyName"]));
    const [omitted] = await model.listByBuildOmitting("b1", "comparisonMetadata", "mode");
    expect(omitted).not.toHaveProperty("comparisonMetadata");
    expect(omitted?.a11yViolations).toContain("serious");
    expect(omitted?.storyId).toBe("a");
  });

  it("projects only the asked build, and handles missing builds and empty lists", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const mine = await model.create("p1", "b1", timedRow("a", "desktop", 5));
    const other = await model.create("p1", "b2", timedRow("b", "desktop", 5));
    expect((await model.listByBuildPick("b1", ["storyId"])).map((row) => row.id)).toEqual([
      mine.id,
    ]);
    expect((await model.listByBuildOmitting("b2", "mode")).map((row) => row.id)).toEqual([
      other.id,
    ]);
    expect(await model.listByBuildPick("missing", ["status"])).toEqual([]);
    expect(await model.listByBuildOmitting("missing", "mode")).toEqual([]);
    expect(await model.listByBuildPick("b1", [])).toEqual([{ id: mine.id }]);
    expect(await model.listByBuildOmitting("b1")).toEqual(await model.listByBuild("b1"));
  });

  it("lists full rows by id within one build, and runs no query for no ids", async () => {
    const { db } = makeDatabase();
    const model = new SnapshotModel(db, { snapshots: db.tables.snapshots });
    const first = await model.create("p1", "b1", timedRow("a", "desktop", 5));
    const second = await model.create("p1", "b1", timedRow("b", "desktop", 5));
    const elsewhere = await model.create("p1", "b2", timedRow("a", "desktop", 5));
    await model.update(first.id, { a11yViolations: JSON.stringify(["rule (serious): help"]) });
    const rows = await model.listByIds("b1", [first.id, elsewhere.id]);
    expect(rows.map((row) => row.id)).toEqual([first.id]);
    expect(rows[0]?.a11yViolations).toContain("serious");
    expect(await model.listByIds("b1", [])).toEqual([]);
    expect((await model.listByIds("b1", [second.id]))[0]?.storyId).toBe("b");
  });
});

const stamp = (n: number): string => `2026-01-0${n}T00:00:00.000Z`;

async function seed() {
  const { db } = makeDatabase();
  const build = (id: string, branch: string, status: string, day: number) =>
    db.insert(db.tables.builds, {
      id,
      projectId: "p1",
      gitSha: "sha",
      gitBranch: branch,
      status,
      createdAt: stamp(day),
      updatedAt: stamp(day),
    } as unknown as Build);
  const model = new SnapshotModel(db);
  const snap = async (buildId: string, storyId = "s", browser = "chromium") => {
    const row = await model.create("p1", buildId, {
      ...timedRow(storyId, "desktop", null),
      browser,
    });
    return row.id;
  };
  return { db, build, snap, model };
}

describe("SnapshotModel.latestEarlierOnBranch", () => {
  const selected = { projectId: "p1", storyId: "s", viewportName: "desktop", browser: "chromium" };

  it("returns the newest earlier snapshot of the branch, skipping failed and cancelled builds", async () => {
    const { build, snap, model } = await seed();
    await build("b1", "x", "approved", 1);
    await build("b2", "x", "reviewing", 2);
    await build("b3", "x", "failed", 3);
    await build("b4", "x", "cancelled", 4);
    await build("b5", "x", "reviewing", 5);
    await snap("b1");
    const wanted = await snap("b2");
    await snap("b3");
    await snap("b4");
    await snap("b5");
    expect((await model.latestEarlierOnBranch(selected, "x", stamp(5)))?.id).toBe(wanted);
  });

  it("ignores other branches, stories and targets, and later builds", async () => {
    const { build, snap, model } = await seed();
    await build("o", "other", "approved", 1);
    await build("b1", "x", "approved", 2);
    await build("late", "x", "approved", 4);
    await snap("o");
    await snap("b1", "t");
    await snap("b1", "s", "firefox");
    await snap("late");
    expect(await model.latestEarlierOnBranch(selected, "x", stamp(3))).toBeNull();
  });
});
