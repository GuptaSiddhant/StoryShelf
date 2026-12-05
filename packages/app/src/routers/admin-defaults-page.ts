/**
 * System → Defaults (ADR 0055, decision 5): the form for the shelf defaults. A site-admin page
 * classed `hosting`; the write is under `CSRF_PATHS` and saves through `ShelfDefaultsModel.set`.
 */
import { ProjectModel, ShelfDefaultsModel, type ShelfDefaults } from "@storyshelf/core/models";
import { isUserFacingError } from "@storyshelf/core/utils";
import type { Context } from "hono";
import type { ShelfRouter } from "../app-types.ts";
import { renderAdminDefaultsPage } from "../pages/admin-defaults.tsx";
import {
  DEFAULT_FIELDS,
  differingCounts,
  readFormValue,
  type DefaultField,
} from "../pages/shelf-defaults-view.ts";
import { TESTING_ONLY } from "../shelf-defaults.ts";
import { getStore, testingEnabled } from "../store.ts";
import { flash } from "./flash.ts";
import { requireSiteAdmin } from "./helpers.ts";
import { hxRedirect } from "./htmx.ts";

/** Register the Defaults page and its save. */
export function registerAdminDefaultsPage(app: ShelfRouter): void {
  app.get("/admin/defaults", async (c) => {
    requireSiteAdmin(c);
    c.header("Cache-Control", "no-store");
    return c.html(await render({}));
  });
  app.post("/admin/defaults", handleSave);
}

async function render(options: {
  values?: Record<string, string>;
  error?: string;
}): Promise<ReturnType<typeof renderAdminDefaultsPage>> {
  const { db, logger } = getStore();
  const defaults = await new ShelfDefaultsModel(db, logger).get();
  const projects = await new ProjectModel(db).list();
  return renderAdminDefaultsPage({
    defaults,
    values: options.values,
    counts: differingCounts(projects, defaults),
    testing: testingEnabled(),
    testingOnly: TESTING_ONLY,
    error: options.error,
  });
}

/** What one shown field posted, as text. */
function postedText(form: Record<string, unknown>, field: DefaultField): string {
  const raw = form[field.key];
  return typeof raw === "string" ? raw : "";
}

/** The shown fields from the form, over the stored document so a hidden testing field is kept. */
function readSubmitted(
  form: Record<string, unknown>,
  stored: ShelfDefaults,
  testing: boolean,
): { settings: Record<string, unknown>; values: Record<string, string> } {
  const shown = DEFAULT_FIELDS.filter((field) => testing || !TESTING_ONLY.has(field.key));
  const values = Object.fromEntries(shown.map((field) => [field.key, postedText(form, field)]));
  const kept = Object.entries(stored).filter(([key]) => !(key in values));
  const set = shown.flatMap((field) => {
    const value = readFormValue(field, values[field.key] ?? "");
    return value === undefined ? [] : [[field.key, value] as const];
  });
  return { settings: Object.fromEntries([...kept, ...set]), values };
}

async function refuse(
  c: Context,
  values: Record<string, string>,
  error: string,
): Promise<Response> {
  return c.html(await render({ values, error }), 400);
}

/** Store the submitted defaults; the refusal's message names the key, anything else is thrown. */
async function saveSubmitted(
  c: Context,
): Promise<{ values: Record<string, string>; error?: string }> {
  const { db, logger, user } = getStore();
  const model = new ShelfDefaultsModel(db, logger);
  const submitted = readSubmitted(await c.req.parseBody(), await model.get(), testingEnabled());
  try {
    await model.set(submitted.settings, user?.id ?? null);
    return { values: submitted.values };
  } catch (error) {
    if (!isUserFacingError(error)) {
      throw error;
    }
    return { values: submitted.values, error: error.message };
  }
}

async function handleSave(c: Context): Promise<Response> {
  requireSiteAdmin(c);
  const saved = await saveSubmitted(c);
  if (saved.error !== undefined) {
    return await refuse(c, saved.values, saved.error);
  }
  flash(c, "Defaults saved");
  return hxRedirect(c, "/admin/defaults");
}
