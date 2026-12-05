/** Handlers for the server-rendered project, build and label pages registered by `ui.ts`. */
import {
  BuildModel,
  LabelModel,
  ProjectActivityModel,
  ProjectModel,
} from "@storyshelf/core/models";
import type { Context } from "hono";
import { renderSkippedBuildPage } from "../pages/build-detail-skipped.tsx";
import { renderComponentPage } from "../pages/component-detail.tsx";
import { renderActiveQueue } from "../pages/compute-jobs.tsx";
import { renderLabelDetailPage } from "../pages/label-detail.tsx";
import { renderProjectActivityPage } from "../pages/project-activity.tsx";
import { renderProjectCreatePage } from "../pages/project-create.tsx";
import { createProjectWithDefaults } from "../shelf-defaults.ts";
import { getStore } from "../store.ts";
import { loadComponentPage } from "./component.handlers.ts";
import { flash } from "./flash.ts";
import { publicMessage } from "./helpers.ts";
import { hxRedirect } from "./htmx.ts";
import { answerReviewPage } from "./review-page.ts";
import { canManageJobs, getQueueView } from "./settings-insights.ts";

/** The trimmed string of a form field, or `undefined` for a missing or non-text entry. */
export function asString(value: FormDataEntryValue | null): string | undefined {
  return typeof value === "string" ? value.trim() : undefined;
}

/** Decode a percent-encoded path remainder; a malformed one is the empty string. */
export function decodeRest(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

/** The part of the request path after `base`, decoded, or "" when the path does not start with it. */
function restOfPath(path: string, base: string): string {
  return path.startsWith(base) ? decodeRest(path.slice(base.length)) : "";
}

interface ProjectFormValues {
  name?: string;
  gitRepository?: string;
  gitDefaultBranch?: string;
}

/** Create the project (with its default labels) and send the browser to its library. */
async function createProject(
  c: Context,
  name: string,
  values: ProjectFormValues,
): Promise<Response> {
  const { gitRepository, gitDefaultBranch } = values;
  const project = await createProjectWithDefaults({
    name,
    gitRepository,
    gitDefaultBranch,
  });
  await new LabelModel(getStore().db).seedFor(project.id);
  flash(c, `Created ${project.name}`);
  return hxRedirect(c, `/projects/${project.slug}/library`);
}

/** `POST /projects/new`: create a project from the form, or re-render the form with the error. */
export async function createProjectFromForm(c: Context): Promise<Response> {
  const form = await c.req.formData();
  const values = {
    name: asString(form.get("name")),
    gitRepository: asString(form.get("gitRepository")),
    gitDefaultBranch: asString(form.get("gitDefaultBranch")),
  };
  if (!values.name) {
    return c.html(renderProjectCreatePage({ values, errors: { name: "Name is required" } }), 400);
  }
  try {
    return await createProject(c, values.name, values);
  } catch (error) {
    const globalError = publicMessage(error, "Failed to create project");
    return c.html(renderProjectCreatePage({ values, globalError }), 400);
  }
}

/** `GET /projects/:slug/jobs`: the project's Activity page, or just the queue card for its refresh. */
export async function answerJobsPage(c: Context): Promise<Response> {
  const slug = c.req.param("slug") ?? "";
  const project = await new ProjectModel(getStore().db).getBySlug(slug);
  if (!project) {
    return c.notFound();
  }
  if (c.req.query("partial") === "queue") {
    return c.html(renderActiveQueue(slug, await getQueueView(project.id)));
  }
  const activity = new ProjectActivityModel(getStore().db);
  const branch = project.gitDefaultBranch;
  return c.html(
    renderProjectActivityPage({
      project,
      builds: await new BuildModel(getStore().db).list(project.id, { limit: 20 }),
      queue: await getQueueView(project.id),
      canRetry: await canManageJobs(project.id),
      trend: await activity.captureTrend(project.id, branch),
      unstable: await activity.unstableStories(project.id),
      coverage: await activity.baselineCoverage(project.id, branch),
    }),
  );
}

/** `GET /projects/:slug/builds/:buildId/diff`: the review stage, or the skipped-build page. */
export async function answerBuildDiffPage(c: Context): Promise<Response> {
  const project = await new ProjectModel(getStore().db).getBySlug(c.req.param("slug") ?? "");
  if (!project) {
    return c.notFound();
  }
  const build = await new BuildModel(getStore().db).get(c.req.param("buildId") ?? "");
  if (!build || build.projectId !== project.id) {
    return c.notFound();
  }
  if (build.status === "skipped") {
    return c.html(await renderSkippedBuildPage(project, build));
  }
  return await answerReviewPage(c, project, build);
}

/** `GET /projects/:slug/labels/:key/*`: the label value comes from the raw path or `?value=`. */
export async function answerLabelDetailPage(c: Context): Promise<Response> {
  const slug = c.req.param("slug") ?? "";
  const key = c.req.param("key") ?? "";
  // Hono's bare `/*` wildcard is not exposed through `param()`, so derive the
  // label value from the raw request path and decode it ourselves.
  // A value with a `.` or `..` segment cannot travel in the path: it comes as `?value=`.
  const value = c.req.query("value") ?? restOfPath(c.req.path, `/projects/${slug}/labels/${key}/`);
  const html = await renderLabelDetailPage(slug, key, value);
  return html ? c.html(html) : c.notFound();
}

/** `GET /projects/:slug/components/*`: the import path comes from the raw path or `?path=`. */
export async function answerComponentPage(c: Context): Promise<Response> {
  const slug = c.req.param("slug") ?? "";
  // An import path with a `.` or `..` segment (`../ui/Button`) comes as `?path=`.
  const path = c.req.query("path") ?? restOfPath(c.req.path, `/projects/${slug}/components/`);
  const { tab, story, build } = c.req.query();
  const data = await loadComponentPage(c, slug, path, tab, story, build);
  return data ? c.html(renderComponentPage(data)) : c.notFound();
}
