import type { Build } from "@storyshelf/core/schema";
import type { Project } from "@storyshelf/core/schema";
import { BUILD_ROW_DEFAULTS, PROJECT_ROW_DEFAULTS } from "@storyshelf/core/test-helpers";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { storybookDir } from "@storyshelf/core/utils";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubRunner } from "../test-runner.ts";

const silentLogger = pino({ level: "silent" });

function mockProject(overrides: Partial<Project> = {}): Project {
  return {
    ...PROJECT_ROW_DEFAULTS,
    id: "p1",
    name: "Test Project",
    slug: "test-project",
    gitRepository: "owner/repo",
    gitDefaultBranch: "main",
    pixelThreshold: 0.1,
    maxDiffRatio: 0.01,
    publicBranchRegex: null,
    executePlay: false,
    playTimeoutMs: 10_000,
    storybookMeta: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function mockBuild(overrides: Partial<Build> = {}): Build {
  return {
    ...BUILD_ROW_DEFAULTS,
    id: "b1",
    projectId: "p1",
    gitSha: "sha-1",
    gitBranch: "main",
    isDefault: true,
    authorEmail: null,
    authorName: null,
    message: null,
    public: false,
    status: "approved",
    snapshotCount: 0,
    changedCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    inheritedCount: 0,
    affectedOnly: true,
    baselineSha: null,
    changedFiles: null,
    affectedImportPaths: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

async function seededLibraryApp(
  index: unknown,
  snapshotExtra: Record<string, unknown> = {},
): Promise<ReturnType<typeof createShelfApp>> {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  await db.insert(db.tables.projects, mockProject());
  await db.insert(db.tables.builds, mockBuild());
  await db.insert(db.tables.snapshots, {
    id: "snap1",
    projectId: "p1",
    buildId: "b1",
    storyId: "components-button--primary",
    storyName: "Primary",
    status: "new",
    storyTitle: "Components/Button",
    screenshotPath: "p1/builds/b1/screenshots/components-button--primary/desktop.png",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...snapshotExtra,
  });
  if (index !== null) {
    objects.set(`${storybookDir("p1", "b1")}/index.json`, Buffer.from(JSON.stringify(index)));
  }
  return createShelfApp({
    database: db,
    storage,
    logger: silentLogger,
    testing: { runner: stubRunner() },
  });
}

async function twoBranchLibraryApp(): Promise<ReturnType<typeof createShelfApp>> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  await db.insert(db.tables.projects, mockProject());
  const builds = [
    mockBuild({ id: "bmain" }),
    mockBuild({
      id: "bfeat",
      gitBranch: "feature/x",
      isDefault: false,
      createdAt: "2026-02-01T00:00:00.000Z",
    }),
  ];
  await Promise.all(builds.map((build) => db.insert(db.tables.builds, build)));
  await Promise.all(
    builds.map((build) =>
      db.insert(db.tables.snapshots, {
        id: `snap-${build.id}`,
        projectId: "p1",
        buildId: build.id,
        storyId: "components-button--primary",
        status: "new",
        storyName: "Primary",
        storyTitle: "Components/Button",
        screenshotPath: `p1/builds/${build.id}/screenshots/s/desktop.png`,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    ),
  );
  return createShelfApp({
    database: db,
    storage,
    logger: silentLogger,
    testing: { runner: stubRunner() },
  });
}

const indexWithDocs = {
  v: 5,
  entries: {
    "components-button--primary": {
      id: "components-button--primary",
      title: "Components/Button",
      name: "Primary",
      type: "story",
    },
    "components-button--docs": {
      id: "components-button--docs",
      title: "Components/Button",
      name: "Docs",
      type: "docs",
    },
  },
};

const indexWithoutDocs = {
  v: 5,
  entries: {
    "components-button--primary": {
      id: "components-button--primary",
      title: "Components/Button",
      name: "Primary",
      type: "story",
    },
  },
};

describe("library routes", () => {
  it("links View Storybook to the latest build of the default branch by default", async () => {
    const app = await twoBranchLibraryApp();
    const body = await (await app.request("/projects/test-project/library")).text();
    expect(body).toContain('href="/_/bmain/"');
    expect(body).not.toContain('href="/_/bfeat/"');
  });

  it("links View Storybook to the latest build of the selected branch", async () => {
    const app = await twoBranchLibraryApp();
    const response = await app.request("/projects/test-project/library?branch=feature%2Fx");
    const body = await response.text();
    expect(body).toContain('href="/_/bfeat/"');
    expect(body).not.toContain('href="/_/test-project/"');
  });

  it("renders a Docs link when the build index has a docs entry for the story", async () => {
    const app = await seededLibraryApp(indexWithDocs);
    const response = await app.request("/projects/test-project/library");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("storyId=components-button--docs");
    expect(body).toContain("viewMode=docs");
  });

  it("omits the Docs link when the build index has no docs entry", async () => {
    const app = await seededLibraryApp(indexWithoutDocs);
    const response = await app.request("/projects/test-project/library");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).not.toContain("viewMode=docs");
    expect(body).toContain("Preview");
  });

  it("lists a snapshot's axe violations on its card, and nothing for a clean one", async () => {
    const text = "image-alt (critical): Images must have alternative text [img] 1 node(s)";
    const flagged = await seededLibraryApp(indexWithoutDocs, {
      a11yViolations: JSON.stringify([text]),
    });
    const body = await (await flagged.request("/projects/test-project/library")).text();
    expect(body).toContain("a11y 1");
    expect(body).toContain("image-alt (critical)");
    const clean = await seededLibraryApp(indexWithoutDocs);
    expect(await (await clean.request("/projects/test-project/library")).text()).not.toContain(
      "a11y 1",
    );
  });

  it("says axe did not run, with the reason, and counts no finding for it", async () => {
    const down = await seededLibraryApp(indexWithoutDocs, {
      a11yViolations: JSON.stringify(["axe unavailable: Execution context was destroyed"]),
    });
    const body = await (await down.request("/projects/test-project/library")).text();
    expect(body).toContain("axe did not run");
    expect(body).toContain("Execution context was destroyed");
    expect(body).not.toContain("a11y 1");
  });

  it("omits the Docs link when the build statics are missing", async () => {
    const app = await seededLibraryApp(null);
    const response = await app.request("/projects/test-project/library");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).not.toContain("viewMode=docs");
    expect(body).toContain("Preview");
  });
});
