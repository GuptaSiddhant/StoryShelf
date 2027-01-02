import { createShelfLogger } from "@storyshelf/core/logger";
import { BuildModel, ProjectModel, SnapshotModel } from "@storyshelf/core/models";
import type { Snapshot } from "@storyshelf/core/schema";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubRunner } from "../test-runner.ts";

/** Moves a freshly created (pending) build to `reviewing`, the status the review page expects. */
async function startReview(
  db: ReturnType<typeof makeDatabase>["db"],
  buildId: string,
): Promise<void> {
  const builds = new BuildModel(db);
  await builds.setStatus(buildId, "capturing");
  await builds.setStatus(buildId, "reviewing");
}

interface Seeded {
  html: string;
  firstId: string;
}

type Db = ReturnType<typeof makeDatabase>["db"];

const SPECS = [
  ["Primary", "changed"],
  ["Secondary", "unchanged"],
  ["Ghost", "new"],
] as const;

/** Create the snapshots, returning ids in the order the review page lists them. */
async function seedSnapshots(db: Db, projectId: string, buildId: string): Promise<string[]> {
  const snapshots = new SnapshotModel(db);
  await Promise.all(
    SPECS.map(async ([name, status]) => {
      const snap = await snapshots.create(projectId, buildId, {
        storyId: `button--${name}`,
        storyName: name,
        storyTitle: "Button",
        viewportName: "desktop",
        viewportWidth: 1280,
        viewportHeight: 720,
        screenshotPath: `shots/${name}.png`,
      });
      await snapshots.update(snap.id, { status });
    }),
  );
  return (await snapshots.listByBuild(buildId)).map((snap) => snap.id);
}

async function reviewPage(
  select: "first" | "none" = "none",
  reviewEnabled = true,
): Promise<Seeded> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const project = await new ProjectModel(db).create({ name: "Docs", reviewEnabled });
  const build = await new BuildModel(db).create(project.id, {
    gitSha: "abc1234def",
    gitBranch: "feature/x",
    authorName: "Ada Lovelace",
  });
  await startReview(db, build.id);
  const ids = await seedSnapshots(db, project.id, build.id);
  const app = createShelfApp({
    testing: { runner: stubRunner() },
    database: db,
    storage,
    logger: createShelfLogger({ level: "silent" }),
  });
  const query = select === "first" ? `?snapshot=${ids[0]}` : "";
  const url = `/projects/${project.slug}/builds/${build.id}/diff${query}`;
  return { html: await (await app.request(url)).text(), firstId: ids[0] ?? "" };
}

describe("review workspace page", () => {
  it("renders header, filmstrip, comparison stage, and action bar", async () => {
    const { html } = await reviewPage();
    expect(html).toContain("feature/x");
    expect(html).toContain("0 of 2 reviewed");
    expect(html).toContain('aria-label="Snapshots"');
    expect(html).toContain("data-compare");
    expect(html).toContain('role="toolbar"');
    expect(html).toContain("<dialog");
  });

  it("shows the snapshot's comment thread, and none when the project has review off", async () => {
    expect((await reviewPage("first")).html).toContain("Add comment");
    expect((await reviewPage("first", false)).html).not.toContain("Add comment");
  });

  it("filters the filmstrip to items needing review by default", async () => {
    const { html } = await reviewPage();
    expect(html).toContain('data-filter="review"');
    expect(html).toContain("Needs review 2");
    expect(html).toContain("All 3");
  });

  it("selects the first open snapshot and offers approve/reject with toasts", async () => {
    const { html } = await reviewPage();
    expect(html).toContain("data-approve");
    expect(html).toContain("data-reject");
    expect(html).toMatch(/data-toast="Approved (?:Primary|Ghost)"/u);
    expect(html).toMatch(/data-toast="Rejected (?:Primary|Ghost)"/u);
    expect(html).toContain('data-toast-tone="warning"');
  });

  it("asks for confirmation before bulk actions", async () => {
    const { html } = await reviewPage();
    expect(html).toContain('hx-confirm="Approve all 2 remaining changes?"');
    expect(html).toContain('hx-confirm="Reject all 2 remaining changes?"');
  });

  it("links neighbours and disables previous on the first snapshot", async () => {
    const { html, firstId } = await reviewPage("first");
    expect(html).toContain('data-snap-next="true"');
    expect(html).not.toContain('data-snap-prev="true"');
    expect(html).toContain(`aria-current="true"`);
    expect(html).toContain(`data-snapshot-id="${firstId}"`);
    expect(html).toMatch(/\b1 \/ 3\b/u);
  });

  it("uses the wide layout so the workspace is not capped at the reading width", async () => {
    const { html } = await reviewPage();
    expect(html).toContain("ss-shell-content-wide-");
  });
});

describe("review page snapshot list", () => {
  it("groups under one component header and labels each status dot", async () => {
    const { html } = await reviewPage();
    expect(html.match(/<h3 class="[^"]*film-group-head/gu)).toHaveLength(1);
    expect(html).toContain('<span class="visually-hidden">Changed</span>');
  });
});

describe("review page breadcrumb", () => {
  it("shows no breadcrumb: Builds is the active tab and the build is the current page", async () => {
    const { html } = await reviewPage();
    expect(html).not.toContain('aria-label="Breadcrumb"');
  });

  it("has no duplicate back-to-builds link in the header (the breadcrumb is the way back)", async () => {
    const { html } = await reviewPage();
    const header = html.slice(
      html.indexOf("<main"),
      html.indexOf("</header>", html.indexOf("<main")),
    );
    expect(header).not.toContain(">Builds<");
  });
});

const MULTI_BROWSER_SPECS = [
  ["chromium", "button--dark", "chromium"],
  ["firefox", "button--dark", "firefox"],
  ["other", "button--light", "chromium"],
] as const;

/** Seed one story in two modes, the first on two engines; returns ids by spec key. */
async function seedMultiBrowser(
  db: Db,
  projectId: string,
  buildId: string,
): Promise<Record<string, string>> {
  const snapshots = new SnapshotModel(db);
  const entries = await Promise.all(
    MULTI_BROWSER_SPECS.map(async ([key, storyId, browser]) => {
      const snap = await snapshots.create(projectId, buildId, {
        storyId,
        storyName: storyId,
        storyTitle: "Button",
        viewportName: storyId.endsWith("dark") ? "dark" : "light",
        viewportWidth: 1280,
        viewportHeight: 720,
        screenshotPath: `shots/${key}.png`,
        browser,
      });
      await snapshots.update(snap.id, { status: "changed" });
      return [key, snap.id] as const;
    }),
  );
  return Object.fromEntries(entries);
}

async function multiBrowserPage(query: (ids: Record<string, string>) => string): Promise<string> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const project = await new ProjectModel(db).create({ name: "Docs" });
  const build = await new BuildModel(db).create(project.id, {
    gitSha: "abc1234def",
    gitBranch: "feature/x",
  });
  await startReview(db, build.id);
  const ids = await seedMultiBrowser(db, project.id, build.id);
  const app = createShelfApp({
    testing: { runner: stubRunner() },
    database: db,
    storage,
    logger: createShelfLogger({ level: "silent" }),
  });
  const url = `/projects/${project.slug}/builds/${build.id}/diff${query(ids)}`;
  return await (await app.request(url)).text();
}

describe("review page with several browsers", () => {
  it("counts one review item per story/mode and offers a shared approval", async () => {
    const html = await multiBrowserPage((ids) => `?snapshot=${ids["chromium"]}`);
    expect(html).toContain("0 of 2 reviewed");
    expect(html).toContain("Needs review 2");
    expect(html).toContain("All 2");
    expect(html).toContain("2 browsers");
    expect(html).toContain("Approve all browsers");
    expect(html).toContain("/stories/button--dark/modes/dark/approve");
    expect(html).toContain("/stories/button--dark/modes/dark/reject");
    expect(html).toMatch(/\b1 \/ 2\b/u);
  });

  it("shows browser tabs and a per-browser escape hatch", async () => {
    const html = await multiBrowserPage((ids) => `?snapshot=${ids["firefox"]}`);
    expect(html).toContain('data-browser-tabs="true"');
    expect(html).toContain("chromium · Changed");
    expect(html).toContain("firefox · Changed");
    expect(html).toContain("Only firefox");
  });

  it("keeps the single-browser flow unchanged for a lone snapshot", async () => {
    const html = await multiBrowserPage((ids) => `?snapshot=${ids["other"]}`);
    expect(html).not.toContain('data-browser-tabs="true"');
    expect(html).not.toContain("Approve all browsers");
    expect(html).toMatch(/\/snapshots\/[A-Z0-9]+\/approve/u);
  });
});

const change = JSON.stringify({
  changed: ["browserVersion"],
  from: { engine: "chromium", browserVersion: "124.0.1" },
  to: { engine: "chromium", browserVersion: "126.0.0" },
});

const unknownChange = JSON.stringify({
  changed: [],
  unknown: ["fontsHash"],
  from: { engine: "chromium", browserVersion: "124.0.1" },
  to: { engine: "chromium", browserVersion: "124.0.1" },
});

/** What a release before the comparison stored for a migration. */
const ZERO_DIFF = { diffPassed: true, diffRatio: 0, diffPixels: 0 } as const;

async function seedMigrated(
  db: Db,
  migrated: boolean,
  branch = "main",
  envChange = change,
  diff: Partial<Snapshot> = ZERO_DIFF,
  strictEnvironment = false,
): Promise<string> {
  const { id } = await new ProjectModel(db).create({ name: "Env" });
  const project = await new ProjectModel(db).update(id, { strictEnvironment });
  const build = await new BuildModel(db).create(project.id, {
    gitSha: "abc1234def",
    gitBranch: branch,
    isDefault: branch === "main",
  });
  const snapshots = new SnapshotModel(db);
  const snap = await snapshots.create(project.id, build.id, {
    storyId: "button--Primary",
    storyName: "Primary",
    storyTitle: "Button",
    viewportName: "desktop",
    viewportWidth: 1280,
    viewportHeight: 720,
    screenshotPath: "shots/Primary.png",
    ...(migrated ? { envChange } : {}),
  });
  await snapshots.update(snap.id, { status: "unchanged", ...diff });
  return `/projects/${project.slug}/builds/${build.id}/diff?snapshot=${snap.id}`;
}

async function pageWithMigration(
  migrated: boolean,
  branch?: string,
  envChange?: string,
  diff?: Partial<Snapshot>,
  strict?: boolean,
): Promise<string> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const url = await seedMigrated(db, migrated, branch, envChange, diff, strict);
  const app = createShelfApp({
    testing: { runner: stubRunner() },
    database: db,
    storage,
    logger: createShelfLogger({ level: "silent" }),
  });
  await app.lifecycle.setup();
  return await (await app.request(url)).text();
}

describe("review page: migrated snapshots on the default branch", () => {
  it("names a migration written by an earlier release and never calls it unchanged or 0 pixels", async () => {
    const html = await pageWithMigration(true);
    for (const text of [
      "Environment migrated",
      "1 of 1 snapshot in",
      "browser version",
      "124.0.1 → 126.0.0",
      "0 differ, 0 within tolerance, 1 not compared",
      "No pixel comparison with the previous image is available",
      "did not capture keep their earlier environment",
    ]) {
      expect(html).toContain(text);
    }
    for (const text of [">Unchanged<", "No diff — within threshold", ">0 px<"]) {
      expect(html).not.toContain(text);
    }
  });

  it("links to the migrated snapshots that differ from their previous image", async () => {
    const compared = JSON.stringify({ ...JSON.parse(change), migration: { compared: true } });
    const html = await pageWithMigration(true, "main", compared, {
      diffPassed: false,
      diffRatio: 0.25,
      diffPixels: 400,
    });
    expect(html).toContain("1 differ, 0 within tolerance, 0 not compared");
    expect(html).toContain("Largest differences:");
    expect(html).toContain("(desktop, 25.0%)");
    expect(html).toContain("The previous image is compared below");
    expect(html).toContain("400 px");
  });
});

describe("review page: the strict environment policy", () => {
  it("says a strict project blocks the check on it, and offers the re-diff that ends it", async () => {
    const html = await pageWithMigration(true, "feature/x", change, ZERO_DIFF, true);
    expect(html).toContain("Environment mismatch blocks the check");
    expect(html).toContain("approving changes does not lift it");
    expect(html).toMatch(/action="[^"]*\/rediff"/u);
  });

  it("never blocks a migration or an unknown component, even in a strict project", async () => {
    for (const [branch, recorded] of [
      ["main", change],
      ["feature/x", unknownChange],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop -- two pages
      const html = await pageWithMigration(true, branch, recorded, ZERO_DIFF, true);
      expect(html, branch).not.toContain("Environment mismatch");
    }
  });
});

describe("review page: capture environment migration", () => {
  it("explains that a feature branch still diffed, against another environment", async () => {
    const html = await pageWithMigration(true, "feature/x");
    expect(html).toContain("Environment mismatch");
    expect(html).toContain("compared against a baseline from a");
    expect(html).toContain("may come from the environment");
    expect(html).not.toContain("Environment migrated");
    expect(html).not.toContain("blocks the check");
  });

  it("says the environment is partly unknown when only the measurement changed, and migrates nothing", async () => {
    for (const branch of ["main", "feature/x"]) {
      // eslint-disable-next-line no-await-in-loop -- two pages
      const html = await pageWithMigration(true, branch, unknownChange);
      expect(html, branch).toContain("Environment partly unknown (measurement updated)");
      expect(html, branch).toContain("installed fonts");
      expect(html, branch).not.toContain("Environment mismatch");
      expect(html, branch).not.toContain("Environment migrated");
    }
  });

  it("shows both notices when a known component changed and another could not be compared", async () => {
    const mixed = JSON.stringify({
      changed: ["browserVersion"],
      unknown: ["fontsHash"],
      from: { engine: "chromium", browserVersion: "124.0.1" },
      to: { engine: "chromium", browserVersion: "126.0.0" },
    });
    for (const branch of ["main", "feature/x"]) {
      // eslint-disable-next-line no-await-in-loop -- two pages
      const html = await pageWithMigration(true, branch, mixed);
      expect(html, branch).toContain("browser version");
      expect(html, branch).toContain("Environment partly unknown (measurement updated)");
      expect(html, branch).toContain("installed fonts");
    }
  });

  it("shows nothing about the environment for an ordinary build", async () => {
    const html = await pageWithMigration(false);
    expect(html).not.toContain("Environment mismatch");
    expect(html).not.toContain("Environment migrated");
  });
});

const VIOLATION =
  "color-contrast (serious): Elements must meet minimum color contrast [button] 1 node(s)";

async function pageWith(violations: string | null): Promise<string> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const project = await new ProjectModel(db).create({ name: "Docs" });
  const build = await new BuildModel(db).create(project.id, {
    gitSha: "abc1234def",
    gitBranch: "feature/x",
  });
  const snap = await new SnapshotModel(db).create(project.id, build.id, {
    storyId: "button--primary",
    storyName: "Primary",
    storyTitle: "Button",
    viewportName: "desktop",
    viewportWidth: 1280,
    viewportHeight: 720,
    screenshotPath: "shots/primary.png",
    a11yViolations: violations,
  });
  await new SnapshotModel(db).update(snap.id, { status: "changed" });
  const app = createShelfApp({
    testing: { runner: stubRunner() },
    database: db,
    storage,
    logger: createShelfLogger({ level: "silent" }),
  });
  const url = `/projects/${project.slug}/builds/${build.id}/diff?snapshot=${snap.id}`;
  return await (await app.request(url)).text();
}

describe("review page: accessibility violations", () => {
  it("shows the findings above the comparison and a count in the filmstrip", async () => {
    const html = await pageWith(JSON.stringify([VIOLATION]));
    expect(html).toContain("Accessibility: 1 found on chromium (does not block)");
    expect(html).toContain("color-contrast (serious)");
    expect(html).toContain("a11y 1");
    expect(html).not.toContain("(chromium)");
  });

  it("sums the findings in the header and offers an a11y filter on the snapshot list", async () => {
    const html = await pageWith(JSON.stringify([VIOLATION, "label (critical): x"]));
    expect(html).toMatch(/Accessibility findings<\/dt><dd[^>]*>2/u);
    expect(html).toMatch(/data-filter-switch[\s\S]*A11y 1/u);
    expect(html).toContain('data-filter="a11y"');
    expect(html).toContain("data-a11y");
  });

  it("shows the build's total on the build page as information only", async () => {
    const html = await pageWith(JSON.stringify([VIOLATION]));
    expect(html).toContain("Accessibility findings");
    expect(html).toContain("On 1 snapshot. Information only; they never change the status.");
    expect(await pageWith(null)).toContain("No findings recorded. Information only.");
  });

  it("offers no a11y filter and no header count when nothing was found", async () => {
    const html = await pageWith(null);
    expect(html).not.toContain("does not block");
    expect(html).not.toContain('value="a11y"');
  });

  it("keeps an `axe unavailable` entry out of every count and shows it as a neutral note", async () => {
    const html = await pageWith(JSON.stringify(["axe unavailable: page crashed"]));
    expect(html).not.toContain("does not block");
    expect(html).not.toContain("a11y 1");
    expect(html).not.toContain('value="a11y"');
    expect(html).not.toContain('data-a11y=""');
    expect(html).toContain("axe did not run on 1 snapshot.");
    expect(html).toContain("axe did not run on chromium");
    expect(html).toContain("page crashed");
  });

  it("reports an `axe unavailable` entry on the build page without calling it a finding", async () => {
    const page = await pageWith(JSON.stringify(["axe unavailable: page crashed"]));
    expect(page).toContain("No findings recorded.");
    expect(page).toContain("axe did not run on 1 snapshot.");
  });

  it("shows nothing for a snapshot without findings or with unreadable data", async () => {
    expect(await pageWith(null)).not.toContain("Accessibility:");
    expect(await pageWith("not json")).not.toContain("Accessibility:");
  });
});

describe("review page action bar", () => {
  it("docks the action bar in the comparison card, with the keys inside the buttons", async () => {
    const { html } = await reviewPage();
    const card = html.slice(html.indexOf("review-comparison-card"));
    // The bar is the card's footer: it comes after the stage and before the comment thread.
    expect(card.indexOf("data-compare")).toBeLessThan(card.indexOf('role="toolbar"'));
    expect(html.indexOf('role="toolbar"')).toBeLessThan(html.indexOf("Add comment"));
    expect(html).toMatch(/<button[^>]*data-approve[^>]*aria-keyshortcuts="a"/u);
    expect(html).toMatch(/<button[^>]*data-reject[^>]*aria-keyshortcuts="r"/u);
    // Approve is the one filled button; Reject is secondary with danger text.
    expect(html).toMatch(/class="[^"]*btn-danger-secondary-sm[^"]*"[^>]*data-reject/u);
    // The hint row ("j k navigate a approve r reject") is gone: only the ? help button stays.
    expect(html).not.toContain("navigate");
    expect(html).toContain("data-shortcuts-open");
  });
});
