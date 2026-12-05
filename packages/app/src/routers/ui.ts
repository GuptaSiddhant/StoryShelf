import type { ShelfRouter } from "../app-types.ts";
import { renderLabelsPage } from "../pages/label-detail.tsx";
import { renderLibraryPage } from "../pages/library.tsx";
import { renderProjectBuildsPage } from "../pages/project-builds.tsx";
import { renderProjectCreatePage } from "../pages/project-create.tsx";
import { renderProjectsPage } from "../pages/projects.tsx";
import { renderRootPage } from "../pages/root.tsx";
import { registerDesignCoverage } from "./design-coverage.ts";
import { registerGetStarted } from "./get-started.tsx";
import { registerSettingsPages } from "./settings.ts";
import {
  answerBuildDiffPage,
  answerComponentPage,
  answerJobsPage,
  answerLabelDetailPage,
  createProjectFromForm,
} from "./ui.handlers.ts";

/** Register the server-rendered HTML pages (projects, builds, diffs, labels, settings). */
export function registerUiPages(app: ShelfRouter): void {
  registerProjectPages(app);
  registerBuildPages(app);
  registerCatalogPages(app);
  registerDesignCoverage(app);
  registerGetStarted(app);
  registerSettingsPages(app);
}

function registerProjectPages(app: ShelfRouter): void {
  app.get("/", async (c) => c.html(await renderRootPage()));
  app.get("/projects", async (c) => c.html(await renderProjectsPage()));
  app.get("/projects/new", async (c) => c.html(await renderProjectCreatePage()));
  app.post("/projects/new", async (c) => await createProjectFromForm(c));
  app.get("/projects/:slug", (c) => c.redirect(`/projects/${c.req.param("slug")}/library`, 302));
}

function registerBuildPages(app: ShelfRouter): void {
  app.get("/projects/:slug/builds", async (c) => {
    const html = await renderProjectBuildsPage(c.req.param("slug"), {
      status: c.req.query("status"),
      branch: c.req.query("branch"),
      skipped: c.req.query("skipped"),
    });
    return html ? c.html(html) : c.notFound();
  });

  // The overview is gone: a build has one page, the review stage (keeps the query string).
  app.get("/projects/:slug/builds/:buildId", (c) => {
    const query = new URL(c.req.url).search;
    const { slug, buildId } = c.req.param();
    return c.redirect(`/projects/${slug}/builds/${buildId}/diff${query}`, 302);
  });

  // The project's Activity page (the URL stays /jobs); the queue card refreshes itself from here.
  app.get("/projects/:slug/jobs", async (c) => await answerJobsPage(c));
  app.get("/projects/:slug/builds/:buildId/diff", async (c) => await answerBuildDiffPage(c));
}

function registerCatalogPages(app: ShelfRouter): void {
  app.get("/projects/:slug/labels", async (c) => {
    const html = await renderLabelsPage(c.req.param("slug"));
    return html ? c.html(html) : c.notFound();
  });
  app.get("/projects/:slug/labels/:key/*", async (c) => await answerLabelDetailPage(c));
  app.get("/projects/:slug/components/*", async (c) => await answerComponentPage(c));
  app.get("/projects/:slug/library", async (c) => {
    const html = await renderLibraryPage(c.req.param("slug"), c.req.query("branch"));
    return html ? c.html(html) : c.notFound();
  });
}
