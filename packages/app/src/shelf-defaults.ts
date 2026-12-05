/** The shelf defaults a create path copies into a new project (ADR 0055, decisions 3 and 4). */
import { ProjectModel, ShelfDefaultsModel, type ShelfDefaults } from "@storyshelf/core/models";
import { isUserFacingError } from "@storyshelf/core/utils";
import { HTTPException } from "hono/http-exception";
import { getStore, type Store } from "./store.ts";
import { assertTargetsSelectable } from "./targets.ts";

type CreateInput = Parameters<ProjectModel["create"]>[0];

/** Settings only a testing deployment uses: stored always, copied only with `testing` on. */
export const TESTING_ONLY: ReadonlySet<string> = new Set([
  "pixelThreshold",
  "maxDiffRatio",
  "browsers",
  "viewports",
  "modesAllowlist",
  "runA11y",
  "runTests",
  "executePlay",
  "playTimeoutMs",
  "detectUnstable",
  "cancelSuperseded",
]);

const reads = new WeakMap<Store, Promise<ShelfDefaults>>();

/** The stored defaults, read at most once per request and only when a create path asks. */
export async function readShelfDefaults(store: Store = getStore()): Promise<ShelfDefaults> {
  let read = reads.get(store);
  if (read === undefined) {
    read = new ShelfDefaultsModel(store.db, store.logger).get();
    reads.set(store, read);
  }
  return await read;
}

/** The defaults a new project copies: testing-only ones are left out while `testing` is off. */
export async function defaultsForCreate(store: Store = getStore()): Promise<ShelfDefaults> {
  const defaults = await readShelfDefaults(store);
  if (store.testing) {
    return defaults;
  }
  const hosting = Object.entries(defaults).filter(([key]) => !TESTING_ONLY.has(key));
  return Object.fromEntries(hosting);
}

/** Create a project: an explicit value, then the shelf default, then the database default. */
export async function createProjectWithDefaults(
  input: CreateInput,
): Promise<Awaited<ReturnType<ProjectModel["create"]>>> {
  const store = getStore();
  const defaults = await defaultsForCreate(store);
  try {
    return await new ProjectModel(store.db).create(input, {
      defaults,
      assertTargets: assertTargetsSelectable,
    });
  } catch (error) {
    // A default the runner cannot capture refuses the create (400), naming the default.
    if (isUserFacingError(error)) {
      throw new HTTPException(400, { message: error.message });
    }
    throw error;
  }
}
