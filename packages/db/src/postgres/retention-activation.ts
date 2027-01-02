/**
 * Switch on lifecycle-aware retention for a Postgres preset (ADR 0039): once the schema is migrated,
 * prepare the baseline pins, then expose `buildReferenceLifecycle`. A recorded baseline source the
 * preparation must not touch leaves the capability off (retention stays fail closed) and is
 * reported through `retentionPause`; fixing the data and restarting turns it on.
 *
 * Only a preset whose every connection is a real session of a shared server calls this (the
 * lifecycle opens one transaction per operation and relies on row locks between sessions).
 */
import type { ReadOnlyRetentionContext } from "@storyshelf/core/adapter/database";
import { assertRetentionReady, sqlSchemaLevelStore } from "@storyshelf/core/adapter/database";
import { sql } from "drizzle-orm";
import {
  prepareAndExpose,
  resetActivation,
  type RetentionActivation,
} from "../lifecycle/retention-activation.ts";
import { createBuildReferenceLifecycle } from "./build-reference-lifecycle.ts";
import { postgresLifecycle } from "./lifecycle-dialect.ts";
import { inTransaction, type LifecycleDatabase } from "./lifecycle-transaction.ts";

export { attachRetention, type RetentionActivation } from "../lifecycle/retention-activation.ts";

/** Prepare the baselines and expose the capability, or the pause (see {@link prepareAndExpose}). */
export async function activateRetention(
  database: unknown,
  state: RetentionActivation,
): Promise<void> {
  resetActivation(state);
  await prepareAndExpose(postgresLifecycle(database), state, state.logger);
}

/**
 * For a `tool` command: expose the lifecycle when this release already prepared the database,
 * judged from `SELECT`s alone. Never migrates, writes `schema_meta` or prepares the pins; the
 * lifecycle's own transactions take the row locks the server's do.
 */
export async function activateRetentionReadOnly(
  database: unknown,
  state: RetentionActivation,
  context: ReadOnlyRetentionContext,
): Promise<void> {
  resetActivation(state);
  const query = async (statement: string): Promise<unknown[]> =>
    await inTransaction(database as LifecycleDatabase, async (tx) => {
      return await tx.query(sql.raw(statement));
    });
  await assertRetentionReady({
    release: context.release,
    store: sqlSchemaLevelStore(query, "postgres"),
    query,
  });
  state.lifecycle = createBuildReferenceLifecycle(database);
}
