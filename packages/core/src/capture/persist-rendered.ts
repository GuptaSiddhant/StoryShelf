import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import { emitAttemptLog } from "../models/capture-attempt.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { mapLimit } from "../utils/map-limit.ts";
import { withBaselineMap, withFreshBrowsers } from "./baseline-resolution.ts";
import { capturesByPhase } from "./capture-targets.ts";
import { persistSnapshot } from "./persist-snapshot.ts";
import { PERSIST_CONCURRENCY, type CaptureContext } from "./pipeline-context.ts";

/** Blocking, flaky and a11y story ids a persist run ended with. */
export interface PersistedSets {
  failed: Set<string>;
  flaky: Set<string>;
  a11y: Set<string>;
}

/**
 * Persist the rendered captures only: screenshots, diffs and snapshot rows, without the
 * inherited snapshots or the build finalize. A sharded capture runs this once per shard.
 */
export async function persistRendered(
  input: CaptureContext,
  renderFailedStoryIds: ReadonlySet<string> = new Set(),
  flakyFailedStoryIds: ReadonlySet<string> = new Set(),
  a11yFailedStoryIds: ReadonlySet<string> = new Set(),
): Promise<PersistedSets> {
  const ctx = await withBaselineMap(await withFreshBrowsers(input));
  const sets: PersistedSets = {
    failed: new Set(renderFailedStoryIds),
    flaky: new Set(flakyFailedStoryIds),
    a11y: new Set(a11yFailedStoryIds),
  };
  // Primary engine first: a newly enabled engine bootstraps from its counterpart.
  for (const group of capturesByPhase(ctx)) {
    // oxlint-disable-next-line no-await-in-loop -- phases must run in order
    await persistGroup(ctx, group, sets);
  }
  await logNonBlockingRenders(ctx, sets);
  return sets;
}

async function persistGroup(
  ctx: CaptureContext,
  group: RenderedSnapshot[],
  sets: PersistedSets,
): Promise<void> {
  await mapLimit(group, PERSIST_CONCURRENCY, async (capture) => {
    try {
      await persistSnapshot(ctx, capture);
      // Each diff is progress: a long, healthy persist phase must not read as a hung job.
      ctx.progress?.();
    } catch (error) {
      await recordPersistFailure(ctx, capture, error, sets);
    }
  });
}

/**
 * A failure in one story/viewport must not abort the other persists. Flaky and a11y stories
 * stay non-blocking even on persist failure; an abandoned run stops, as it is not a failure of
 * this story.
 */
async function recordPersistFailure(
  ctx: CaptureContext,
  capture: RenderedSnapshot,
  error: unknown,
  sets: PersistedSets,
): Promise<void> {
  if (error instanceof JobAbortedError) throw error;
  const where = { storyId: capture.story.id, viewport: capture.viewportName };
  if (sets.flaky.has(where.storyId) || sets.a11y.has(where.storyId)) {
    const message = "capture failed for flaky/a11y story (non-blocking)";
    ctx.logger?.warn({ ...where, err: error }, message);
    await emitAttemptLog(ctx.recordLog, ctx.logger, "warn", message, { ...where });
  } else {
    sets.failed.add(where.storyId);
  }
  ctx.logger?.error({ ...where, err: error }, "capture failed for story");
  await emitAttemptLog(ctx.recordLog, ctx.logger, "error", "capture failed for story", {
    ...where,
  });
}

/** Also log flaky and a11y render failures as warnings, one attempt-log line per story in order. */
async function logNonBlockingRenders(ctx: CaptureContext, sets: PersistedSets): Promise<void> {
  for (const id of sets.flaky) {
    if (!sets.failed.has(id)) {
      ctx.logger?.warn({ storyId: id }, "flaky story failed (non-blocking)");
      // oxlint-disable-next-line no-await-in-loop -- attempt-log lines keep the story order
      await emitAttemptLog(ctx.recordLog, ctx.logger, "warn", "flaky story failed (non-blocking)", {
        storyId: id,
      });
    }
  }
  for (const id of sets.a11y) {
    if (!sets.failed.has(id) && !sets.flaky.has(id)) {
      ctx.logger?.info({ storyId: id }, "a11y violations found (non-blocking)");
      // oxlint-disable-next-line no-await-in-loop -- attempt-log lines keep the story order
      await emitAttemptLog(
        ctx.recordLog,
        ctx.logger,
        "warn",
        "a11y violations found (non-blocking)",
        {
          storyId: id,
        },
      );
    }
  }
}
