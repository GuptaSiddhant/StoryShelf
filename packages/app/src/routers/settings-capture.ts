import { isCaptureTarget, type CaptureTarget } from "@storyshelf/core/adapter/capture-runner";
import { resolveBrowsers } from "@storyshelf/core/capture";
import { ProjectModel } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";
import { storybookUrlTtlOverrideError } from "@storyshelf/core/utils";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ShelfRouter } from "../app-types.ts";
import { BrowserExtras } from "../pages/settings-capture.tsx";
import { settingsHref } from "../pages/settings-tabs.ts";
import { targetChoices } from "../pages/target-choices.ts";
import { getStore } from "../store.ts";
import { assertTargetsSelectable, runnerTargets } from "../targets.ts";
import { toProjectPatch } from "./capture-config.ts";
import { refreshEnvironmentPolicy } from "./environment-policy.ts";
import { flash } from "./flash.ts";
import { resolveAuthorizedProject } from "./helpers.ts";
import { hxRedirect } from "./htmx.ts";
import { asString, renderSettingsPage } from "./settings.handlers.ts";

/** Capture settings: browsers (primary + extras), the mode allowlist and the signed URL lifetime. */
export function registerCaptureSettings(app: ShelfRouter): void {
  app.get("/projects/:slug/settings/capture/extras", handleExtrasFragment);
  app.post("/projects/:slug/settings/capture", handleCaptureUpdate);
  app.post("/projects/:slug/settings/capture/superseded", handleSupersededUpdate);
  app.post("/projects/:slug/settings/capture/environment", handleEnvironmentUpdate);
  app.post("/projects/:slug/settings/thresholds", handleThresholdsUpdate);
}

const EXTRA_PREFIX = "extra_";

/** Primary target first, then the ticked extras; throws 400 when the form is malformed. */
function readBrowsers(form: FormData): CaptureTarget[] {
  const primary = asString(form.get("browser")) ?? "chromium";
  if (!isCaptureTarget(primary)) throw badBrowser(primary);
  const extras = [...form.entries()].flatMap(([key, value]) =>
    key.startsWith(EXTRA_PREFIX) && value === key.slice(EXTRA_PREFIX.length)
      ? [key.slice(EXTRA_PREFIX.length)]
      : [],
  );
  const bad = extras.find((extra) => !isCaptureTarget(extra));
  if (bad !== undefined) throw badBrowser(bad);
  return [...new Set([primary, ...(extras as CaptureTarget[])])];
}

function badBrowser(value: string): HTTPException {
  return new HTTPException(400, { message: `Unknown browser "${value}"` });
}

/** Mode names, one per line (blank lines and surrounding space ignored). */
function readAllowlist(form: FormData): string[] | null {
  const lines = (asString(form.get("modesAllowlist")) ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.length > 0 ? lines : null;
}

/** Seconds of the signed Storybook URL lifetime; empty derives it from the stories (null). */
function readUrlTtl(form: FormData): number | null {
  const raw = asString(form.get("storybookUrlTtlSeconds"));
  if (!raw) return null;
  const seconds = Number(raw);
  const message = storybookUrlTtlOverrideError(seconds);
  if (message !== undefined) {
    throw new HTTPException(400, { message });
  }
  return seconds;
}

async function reject(c: Context, message: string): Promise<Response> {
  return c.html((await renderSettingsPage(c, "capture", { globalError: message })) ?? "", 400);
}

async function saveCapture(
  project: Project,
  form: FormData,
  browsers: CaptureTarget[],
): Promise<void> {
  const patch = toProjectPatch({
    browsers: browsers.length > 1 ? browsers : null,
    browser: browsers[0],
    modesAllowlist: readAllowlist(form),
    storybookUrlTtlSeconds: readUrlTtl(form),
  });
  await new ProjectModel(getStore().db).update(project.id, patch);
}

async function handleCaptureUpdate(c: Context): Promise<Response> {
  const project = await resolveAuthorizedProject(c, c.req.param("slug") ?? "", "admin");
  const form = await c.req.formData();
  try {
    const browsers = readBrowsers(form);
    await assertTargetsSelectable(browsers, resolveBrowsers(project));
    await saveCapture(project, form, browsers);
  } catch (error) {
    if (error instanceof HTTPException) return await reject(c, error.message);
    throw error;
  }
  flash(c, "Capture settings saved");
  return hxRedirect(c, settingsHref(project.slug, "capture"));
}

/** A fraction from 0 to 1, or undefined when the field is blank or not in range. */
function fractionOf(raw: string | undefined): number | undefined | null {
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

/** Diff thresholds: how different two captures may be before a snapshot counts as changed. */
async function handleThresholdsUpdate(c: Context): Promise<Response> {
  const project = await resolveAuthorizedProject(c, c.req.param("slug") ?? "", "admin");
  const form = await c.req.formData();
  const pixelThreshold = fractionOf(asString(form.get("pixelThreshold")));
  const maxDiffRatio = fractionOf(asString(form.get("maxDiffRatio")));
  if (typeof pixelThreshold !== "number" || typeof maxDiffRatio !== "number") {
    return c.html(
      (await renderSettingsPage(c, "thresholds", {
        globalError: "Both thresholds are required, as numbers from 0 to 1",
      })) ?? "",
      400,
    );
  }
  await new ProjectModel(getStore().db).update(project.id, { pixelThreshold, maxDiffRatio });
  flash(c, "Thresholds saved");
  return hxRedirect(c, settingsHref(project.slug, "thresholds"));
}

/** The cancel-superseded switch (ADR 0045); admins only. An unticked box sends no field. */
async function handleSupersededUpdate(c: Context): Promise<Response> {
  const project = await resolveAuthorizedProject(c, c.req.param("slug") ?? "", "admin");
  const form = await c.req.formData();
  await new ProjectModel(getStore().db).update(project.id, {
    cancelSuperseded: form.get("cancelSuperseded") === "true",
  });
  flash(c, "Superseded-build setting saved");
  return hxRedirect(c, `/projects/${project.slug}/settings/capture`);
}

/** The environment mismatch policy (ADR 0038); admins only. An unticked box sends no field. */
async function handleEnvironmentUpdate(c: Context): Promise<Response> {
  const project = await resolveAuthorizedProject(c, c.req.param("slug") ?? "", "admin");
  const form = await c.req.formData();
  const updated = await new ProjectModel(getStore().db).update(project.id, {
    strictEnvironment: form.get("strictEnvironment") === "true",
  });
  await refreshEnvironmentPolicy(project, updated);
  flash(c, "Environment mismatch setting saved");
  return hxRedirect(c, settingsHref(project.slug, "capture"));
}

/** The "Also capture on" boxes for the primary just picked; ticks already made are kept. */
async function handleExtrasFragment(c: Context): Promise<Response> {
  const project = await resolveAuthorizedProject(c, c.req.param("slug") ?? "", "admin");
  const query = c.req.query();
  const primary = query["browser"] ?? "chromium";
  if (!isCaptureTarget(primary)) throw badBrowser(primary);
  const extras = Object.keys(query)
    .filter((key) => key.startsWith(EXTRA_PREFIX))
    .map((key) => key.slice(EXTRA_PREFIX.length));
  const current = resolveBrowsers(project);
  const { choices } = targetChoices(await runnerTargets(), current);
  return c.html(BrowserExtras({ primary, extras, disabled: false, choices }));
}
