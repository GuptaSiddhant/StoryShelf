/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
import { BaselineModel } from "../models/baseline.ts";
import { BuildModel } from "../models/build.ts";
import { emitAttemptLog } from "../models/capture-attempt.ts";
import type { BuildStatus } from "../types.ts";
import type { CaptureContext } from "./pipeline-context.ts";

/** A failed capture fails the build; default-branch builds otherwise auto-approve. */
export function finalBuildStatus(
  isDefault: boolean,
  failedCount: number,
  hasCaptures: boolean,
  build: { changedCount: number },
): BuildStatus {
  if (failedCount > 0) {
    return "failed";
  }
  if (isDefault || (hasCaptures && build.changedCount === 0)) {
    return "approved";
  }
  return "reviewing";
}

/** Story ids a run ended with, by how they count against the build. */
interface FailureSets {
  failed: ReadonlySet<string>;
  flaky: ReadonlySet<string>;
  a11y: ReadonlySet<string>;
}

/**
 * Close out a capture: roll the snapshot counts up, set the build's final status from the failed
 * story ids, and (on the default branch) drop baselines of stories that no longer exist.
 * A build already cancelled when this starts is left untouched (`cancelled` is terminal). A cancel or
 * retry that lands after that check can still see the counts rolled up. One that lands before the
 * generation-fenced status write makes that write refuse, and then the orphan removal is skipped
 * too; one that lands after the write does not stop the orphan removal that follows it.
 */
export async function finalizeBuild(
  ctx: CaptureContext,
  storyIds: ReadonlySet<string>,
  failedStoryIds: ReadonlySet<string>,
  flakyFailedStoryIds: ReadonlySet<string> = new Set(),
  a11yFailedStoryIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  const builds = new BuildModel(ctx.db, ctx.tables, ctx.logger, ctx.hold);
  if (await isCancelled(ctx, builds)) return;
  const build = await builds.updateCounts(ctx.build.id);
  const hasCaptures = storyIds.size > 0;
  const status = finalBuildStatus(ctx.build.isDefault, failedStoryIds.size, hasCaptures, build);
  await logNonBlocking(ctx, {
    failed: failedStoryIds,
    flaky: flakyFailedStoryIds,
    a11y: a11yFailedStoryIds,
  });
  if (!(await writeFinalStatus(ctx, builds, status))) return;

  if (ctx.build.isDefault && hasCaptures) {
    const baselines = new BaselineModel(ctx.db, ctx.tables, ctx.storage, ctx.secret);
    await baselines.removeOrphans(ctx.project.id, new Set(storyIds));
  }
}

async function isCancelled(ctx: CaptureContext, builds: BuildModel): Promise<boolean> {
  if ((await builds.get(ctx.build.id))?.status !== "cancelled") return false;
  ctx.logger?.debug({ buildId: ctx.build.id }, "build is cancelled; finalize skipped");
  return true;
}

/** Flaky and a11y failures do not block: log a warning when only they failed. */
async function logNonBlocking(ctx: CaptureContext, sets: FailureSets): Promise<void> {
  if (sets.failed.size > 0) return;
  if (sets.flaky.size > 0) {
    const flakyStoryIds = [...sets.flaky];
    ctx.logger?.warn({ flakyStoryIds }, "flaky stories failed (non-blocking)");
    await emitAttemptLog(ctx.recordLog, ctx.logger, "warn", "flaky stories failed (non-blocking)", {
      flakyStoryIds,
    });
  }
  if (sets.a11y.size > 0) {
    const a11yStoryIds = [...sets.a11y];
    ctx.logger?.info({ a11yStoryIds }, "a11y violations found (non-blocking)");
    await emitAttemptLog(
      ctx.recordLog,
      ctx.logger,
      "warn",
      "a11y violations found (non-blocking)",
      {
        a11yStoryIds,
      },
    );
  }
}

/** Write the status at this run's generation; false when a cancel or retry landed first. Throws when the job went to a later attempt. */
async function writeFinalStatus(
  ctx: CaptureContext,
  builds: BuildModel,
  status: BuildStatus,
): Promise<boolean> {
  const { applied, build: written } = await builds.setStatusAtGeneration(
    ctx.build.id,
    status,
    ctx.build.captureGeneration ?? 0,
  );
  if (!applied) {
    // Refused because another attempt runs the job: this run stops, and that one ends the build.
    await ctx.hold?.check();
    // A cancel or a retry landed after the check above: the status write was refused, so the run
    // neither finishes the build nor drops baselines of the stories a partial run did not reach.
    ctx.logger?.info(
      { buildId: ctx.build.id, status: written?.status },
      "build was cancelled or retried during finalize; status and orphans kept",
    );
  }
  return applied;
}
