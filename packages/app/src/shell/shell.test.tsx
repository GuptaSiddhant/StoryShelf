import { createShelfLogger } from "@storyshelf/core/logger";
import { BuildModel, ProjectModel } from "@storyshelf/core/models";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import { assetManifest } from "../asset-manifest.ts";
import { DOCS_HOME_URL } from "../docs-urls.ts";
import { createShelfApp } from "../index.tsx";
import { stubRunner } from "../test-runner.ts";

type Db = ReturnType<typeof makeDatabase>["db"];

async function page(
  path: string,
  seed?: (db: Db) => Promise<void>,
  ui?: Record<string, unknown>,
  testing = true,
  headers?: Record<string, string>,
): Promise<string> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  await seed?.(db);
  const app = createShelfApp({
    database: db,
    storage,
    ...(testing ? { testing: { runner: stubRunner() } } : {}),
    ...(ui ? { ui } : {}),
    logger: createShelfLogger({ level: "silent" }),
  });
  return await (await app.request(path, headers ? { headers } : undefined)).text();
}

const twoProjects = async (db: Db): Promise<void> => {
  const projects = new ProjectModel(db);
  await projects.create({ name: "Alpha" });
  await projects.create({ name: "Beta" });
};

describe("app shell", () => {
  it("references hashed assets and mounts the toast region and the shortcuts dialog", async () => {
    const html = await page("/projects");
    expect(html).toContain(`src="${assetManifest.htmx.href}"`);
    expect(html).toContain("data-toast-region");
    expect(html).toContain("<dialog");
    expect(html).toContain("data-shortcuts");
    expect(html).not.toContain("<aside");
  });

  it("puts the skip link first and lands it on main, past the bar", async () => {
    const html = await page("/projects/alpha/settings/access", twoProjects);
    const skip = html.indexOf('class="skip-link" href="#main-content"');
    expect(skip).toBeGreaterThan(-1);
    expect(skip).toBeLessThan(html.indexOf('role="banner"'));
    expect(html.indexOf('id="main-content"')).toBeGreaterThan(html.indexOf('aria-label="Project"'));
  });
});

describe("project tabs", () => {
  it("is one nav named Project with a link per destination and one aria-current", async () => {
    const html = bar(await page("/projects/alpha/library", twoProjects));
    expect(html.match(/<nav /gu)).toHaveLength(1);
    expect(html).toContain('<nav class="topbar__tabs" aria-label="Project"');
    expect(html).not.toContain(`role="tablist"`);
    for (const label of ["Builds", "Library", "Activity", "Settings"]) {
      expect(html).toContain(label);
    }
    expect(html.match(/aria-current="page"/gu)).toHaveLength(1);
    expect(html).toMatch(/href="\/projects\/alpha\/library" aria-current="page"/u);
  });

  it("scrolls the current tab into view through the shell script", async () => {
    expect(bar(await page("/projects/alpha/library", twoProjects))).toContain("data-scroll-active");
  });

  it("shows no tabs and no current tab outside a project, and none for System", async () => {
    const bars = (
      await Promise.all(["/projects", "/admin"].map(async (path) => await page(path)))
    ).map((html) => bar(html));
    for (const html of bars) {
      expect(html).not.toContain('aria-label="Project"');
      expect(html).not.toContain('class="topbar__tablist"');
    }
  });

  it("makes Activity current on its own page, not Settings", async () => {
    const html = bar(await page("/projects/alpha/jobs", twoProjects));
    expect(html).toMatch(/projects\/alpha\/jobs" aria-current="page"/u);
    expect(html.match(/aria-current="page"/gu)).toHaveLength(1);
  });

  it("reads the review count as 'Builds, 3 to review' and omits it at zero", async () => {
    const none = bar(await page("/projects/alpha/builds", twoProjects));
    expect(none).not.toContain("to review");
    const waiting = bar(
      await page("/projects/alpha/builds", async (db) => {
        const project = await new ProjectModel(db).create({ name: "Alpha" });
        const builds = new BuildModel(db);
        await Promise.all(
          ["a", "b", "c"].map(async (sha) => {
            const build = await builds.create(project.id, { gitSha: sha, gitBranch: "main" });
            await builds.setStatus(build.id, "capturing");
            await builds.setStatus(build.id, "reviewing");
          }),
        );
      }),
    );
    expect(waiting).toContain('aria-hidden="true">3</span>');
    expect(waiting).toContain('<span class="visually-hidden">, 3 to review</span>');
    expect(waiting).not.toContain("aria-live");
  });
});

describe("help menu", () => {
  it("lists the six entries, the docs ones from one place, and prefills only the version", async () => {
    const html = bar(await page("/projects"));
    const help = html.slice(html.indexOf('aria-label="Help"'), html.indexOf('aria-label="Account'));
    for (const entry of [
      "Documentation",
      "API reference",
      "OpenAPI spec",
      "Keyboard shortcuts",
      "What&#39;s new in",
      "Report a problem",
    ]) {
      expect(help).toContain(entry);
    }
    expect(help).toContain(`href="${DOCS_HOME_URL}"`);
    expect(help).toContain('href="/api/v1/docs"');
    expect(help).toContain("data-shortcuts-open");
    const report = /href="(?<url>https:\/\/github\.com[^"]+)"/u.exec(help)?.groups?.["url"] ?? "";
    expect(report).toContain("StoryShelf+version");
    expect(report).not.toMatch(/localhost|example\.com|alpha/iu);
  });

  it("repeats the help entries inside the account menu for phones", async () => {
    const html = bar(await page("/projects"));
    const account = html.slice(html.indexOf('aria-label="Account'));
    expect(account).toContain("topbar__phone-only");
    expect(account).toContain("Report a problem");
  });
});

describe("account, theme and System", () => {
  it("offers Light, Dark and System in the account menu, not as a bar button", async () => {
    const html = bar(await page("/projects"));
    const account = html.slice(html.indexOf('aria-label="Account'));
    for (const mode of ["light", "dark", "system"]) {
      expect(account).toContain(`data-theme-set="${mode}"`);
    }
  });

  it("links System for everyone while sign-in is off, and marks it current on /admin", async () => {
    expect(bar(await page("/projects"))).toContain('href="/admin"');
    expect(bar(await page("/admin"))).toMatch(
      /href="\/admin" aria-label="System" aria-current="page"/u,
    );
  });

  it("does not render the old sidebar or its controls", async () => {
    const html = await page("/projects");
    expect(html).not.toContain("<aside");
    expect(html).not.toContain("data-sidebar-collapse");
    expect(html).not.toContain("sidebar__");
  });
});

describe("brand mark", () => {
  it("links the bundled bare mark as the favicon", async () => {
    const html = await page("/projects");
    expect(html).toContain(
      `<link rel="icon" type="image/svg+xml" href="${assetManifest.favicon.href}"/>`,
    );
  });

  it("keeps the enforced favicon even when ui.favicon is supplied", async () => {
    const html = await page("/projects", undefined, { favicon: "https://acme.test/brand.ico" });
    expect(html).toContain(`href="${assetManifest.favicon.href}"`);
    expect(html).not.toContain("brand.ico");
  });

  it("falls back to the mark as the logo", async () => {
    const html = await page("/projects");
    expect(html).toContain(`<img class="topbar__logo" src="${assetManifest.mark.href}"`);
  });

  it("lets ui.logo override the logo", async () => {
    const html = await page("/projects", undefined, { logo: "https://acme.test/logo.svg" });
    expect(html).toContain('src="https://acme.test/logo.svg"');
    expect(html).not.toContain(`<img class="topbar__logo" src="${assetManifest.mark.href}"`);
  });

  it("keeps the enforced favicon when ui.logo is overridden", async () => {
    const html = await page("/projects", undefined, { logo: "https://acme.test/logo.svg" });
    expect(html).toContain(
      `<link rel="icon" type="image/svg+xml" href="${assetManifest.favicon.href}"/>`,
    );
  });
});

/** The rendered top bar markup. */
function bar(html: string): string {
  return html.slice(html.indexOf('role="banner"'), html.indexOf("</header>"));
}

describe("project picker and breadcrumb", () => {
  it("lists All projects first, then each project (opening its Builds), without script", async () => {
    const html = bar(await page("/projects/alpha/builds", twoProjects));
    expect(html).toContain('aria-label="Project: Alpha"');
    expect(html).toContain("<details");
    expect(html.indexOf("All projects")).toBeLessThan(html.indexOf(">Beta<"));
    expect(html).toContain('href="/projects/beta/builds"');
  });

  it("shows no breadcrumb on a section's own sub-page, where the tab already names it", async () => {
    const section = await page("/projects/alpha/builds", twoProjects);
    const deeper = await page("/projects/alpha/settings/access", twoProjects);
    expect(section).not.toContain('aria-label="Breadcrumb"');
    expect(deeper).not.toContain('aria-label="Breadcrumb"');
  });

  it("draws a deeper page's trail directly above its h1, inside main", async () => {
    const html = await page("/admin/storage");
    const crumb = html.indexOf('aria-label="Breadcrumb"');
    expect(crumb).toBeGreaterThan(html.indexOf("<main"));
    expect(crumb).toBeLessThan(html.indexOf("<h1"));
    expect(html.slice(crumb, html.indexOf("<h1"))).toContain(">System</a>");
    expect(html.match(/aria-label="Breadcrumb"/gu)).toHaveLength(1);
  });

  it("reads 'All projects' on global pages with no breadcrumb", async () => {
    const projects = await page("/projects");
    const admin = await page("/admin");
    expect(projects).toContain('aria-label="Project: All projects"');
    expect(projects).not.toContain('aria-label="Breadcrumb"');
    expect(admin).not.toContain('aria-label="Breadcrumb"');
  });
});

describe("landmarks and headings", () => {
  it("the not-found page has one h1, a main, and the top bar for a signed-in visitor", async () => {
    const html = await page("/projects/missing/builds", undefined, undefined, true, {
      accept: "text/html",
    });
    expect(html.match(/<h1[ >]/gu)).toHaveLength(1);
    expect(html).toContain('id="main-content"');
    expect(html).toContain('role="banner"');
  });
});
