/**
 * Switching lifecycle-aware retention on for an adapter (ADR 0039): once the schema is migrated,
 * prepare the baseline pins, then expose `buildReferenceLifecycle`. A recorded baseline source the
 * preparation must not touch leaves the capability off (retention stays fail closed) and is
 * reported through `retentionPause`; fixing the data and restarting turns it on. Which connections
 * may do this at all is decided in each dialect's own `retention-activation.ts`.
 */
import type {
  BuildReferenceLifecycle,
  DatabaseAdapter,
  ReadOnlyRetentionContext,
  RetentionPause,
} from "@storyshelf/core/adapter/database";
import { BaselineSourceIntegrityError } from "@storyshelf/core/adapter/database";
import type { Logger } from "@storyshelf/core/logger";
import { prepareBaselines, type PreparationResult } from "./baseline-preparation.ts";
import { lifecycleOver } from "./build-reference-lifecycle.ts";
import type { Dialect } from "./dialect.ts";

/** What boot decided; read through getters, so the adapter reflects a later activation. */
export interface RetentionActivation {
  lifecycle?: BuildReferenceLifecycle;
  pause?: RetentionPause;
  logger?: Logger;
}

/** Forget an earlier decision: until this activation ends, the capability is off. */
export function resetActivation(state: RetentionActivation): void {
  delete state.lifecycle;
  delete state.pause;
}

/**
 * Prepare the baselines and expose the capability. Any failure other than a
 * {@link BaselineSourceIntegrityError} propagates: the boot fails rather than guess. `prepare` is the
 * run over the dialect's locks unless the dialect has its own (SQLite, which plans it in one statement).
 */
export async function prepareAndExpose(
  dialect: Dialect,
  state: RetentionActivation,
  log?: Logger,
  prepare = async (): Promise<PreparationResult> => await prepareBaselines(dialect),
): Promise<void> {
  const startedAt = performance.now();
  try {
    const prepared = await prepare();
    state.lifecycle = lifecycleOver(dialect);
    log?.info(
      { ...prepared, ms: Math.round(performance.now() - startedAt) },
      "baseline references prepared; build retention is active",
    );
  } catch (error) {
    if (!(error instanceof BaselineSourceIntegrityError)) throw error;
    pauseRetention(state, error, log);
  }
}

/** Keep the capability off and say why, once, so the System page and the log agree. */
function pauseRetention(
  state: RetentionActivation,
  error: BaselineSourceIntegrityError,
  log: Logger | undefined,
): void {
  const { baselineId, buildId, problem } = error;
  state.pause = { baselineId, buildId, problem };
  log?.error(
    { baselineId, buildId, problem },
    "retention is paused: a baseline has an invalid source build; fix the data and restart",
  );
}

/** Define the capability, the pause and `setLogger` on the adapter, reading `state` when asked. */
export function attachRetention(
  adapter: DatabaseAdapter,
  state: RetentionActivation,
  readOnly?: (context: ReadOnlyRetentionContext) => Promise<void>,
): DatabaseAdapter {
  if (readOnly) {
    Object.defineProperty(adapter, "activateRetentionReadOnly", {
      enumerable: true,
      value: readOnly,
    });
  }
  Object.defineProperties(adapter, {
    // Assignable, so a test can swap in a wrapped capability; production code only reads it.
    buildReferenceLifecycle: {
      enumerable: true,
      get: () => state.lifecycle,
      set: (value: BuildReferenceLifecycle | undefined) => {
        state.lifecycle = value;
      },
    },
    retentionPause: { enumerable: true, get: () => state.pause },
    setLogger: {
      enumerable: true,
      value: (logger: Logger): void => {
        state.logger = logger;
      },
    },
  });
  return adapter;
}
