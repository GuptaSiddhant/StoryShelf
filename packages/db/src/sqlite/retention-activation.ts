/**
 * Switch on lifecycle-aware retention for a SQLite file (ADR 0039): once the schema is migrated,
 * prepare the baseline pins, then expose `buildReferenceLifecycle`. A recorded baseline source the
 * preparation must not touch leaves the capability off (retention stays fail closed) and is
 * reported through `retentionPause`; fixing the data and restarting turns it on.
 */
import type { ReadOnlyRetentionContext } from "@storyshelf/core/adapter/database";
import {
  assertRetentionReady,
  RetentionNotReadyError,
  sqlSchemaLevelStore,
} from "@storyshelf/core/adapter/database";
import { DatabaseSync } from "node:sqlite";
import type { PreparationResult } from "../lifecycle/baseline-preparation.ts";
import {
  prepareAndExpose,
  resetActivation,
  type RetentionActivation,
} from "../lifecycle/retention-activation.ts";
import { prepareBaselineReferences } from "./baseline-preparation.ts";
import { createBuildReferenceLifecycle } from "./build-reference-lifecycle.ts";
import { sqliteLifecycle } from "./lifecycle-dialect.ts";

export { attachRetention, type RetentionActivation } from "../lifecycle/retention-activation.ts";

/**
 * Prepare the baselines and expose the capability, or the pause (see {@link prepareAndExpose}). A
 * shared file is required (the lifecycle opens its own connections), so an in-memory database never
 * gets one.
 */
export async function activateRetention(path: string, state: RetentionActivation): Promise<void> {
  resetActivation(state);
  if (path === ":memory:") return;
  const prepare = async (): Promise<PreparationResult> => await prepareBaselineReferences(path);
  await prepareAndExpose(sqliteLifecycle(path), state, state.logger, prepare);
}

/**
 * For a `tool` command: expose the lifecycle when this release already prepared the file, judged
 * from a read-only connection. Never migrates, writes `schema_meta` or prepares the pins; the
 * lifecycle it exposes opens its own connections and takes the same write lock as the server's,
 * so a second process beside a running server serializes with it exactly as two requests do.
 */
export async function activateRetentionReadOnly(
  path: string,
  state: RetentionActivation,
  context: ReadOnlyRetentionContext,
): Promise<void> {
  resetActivation(state);
  if (path === ":memory:") {
    throw new RetentionNotReadyError("Build retention needs a database file, not memory.");
  }
  const sqlite = new DatabaseSync(path, { readOnly: true, returnArrays: true });
  try {
    const query = async (sql: string): Promise<unknown[]> =>
      await Promise.resolve(sqlite.prepare(sql).all());
    await assertRetentionReady({
      release: context.release,
      store: sqlSchemaLevelStore(query, "sqlite"),
      query,
    });
  } finally {
    sqlite.close();
  }
  state.lifecycle = createBuildReferenceLifecycle(path);
}
