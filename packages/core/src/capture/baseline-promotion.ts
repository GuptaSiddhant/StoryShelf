import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import { ReferenceGenerationConflict } from "../adapters/database.ts";
import { BaselineWriteConflict } from "../models/baseline-conflict.ts";
import { BaselinePromotionRefused } from "../models/baseline-promotion-refused.ts";
import { BaselineModel } from "../models/baseline.ts";
import type { Baseline } from "../schema/baseline.ts";
import type { Snapshot } from "../schema/snapshot.ts";
import type { CaptureFingerprint } from "./capture-fingerprint.ts";
import { browserOf, modeJsonOf } from "./capture-targets.ts";
import type { CaptureContext } from "./pipeline-context.ts";

/** What a capture becomes as a baseline. */
export interface PromotionTarget {
  snapshotId: string;
  capture: RenderedSnapshot;
  screenshot: string;
  now: CaptureFingerprint;
  options: { mode: string | null; browser: string };
}

/**
 * Make the captured screenshot the baseline, fenced on the build: a build that was cancelled (or
 * retried, so this run is stale) while the story was in flight moves no baseline. The snapshot row
 * already written stays as partial diagnostic data. Every baseline write goes through the model's
 * `upsert`, which uses the fenced `buildReferenceLifecycle` capability (ADR 0039).
 */
export async function promoteBaseline(ctx: CaptureContext, what: PromotionTarget): Promise<void> {
  const baselines = new BaselineModel(ctx.db, ctx.tables, ctx.storage, ctx.secret);
  try {
    await baselines.upsert(
      ctx.project.id,
      what.capture.story.id,
      what.capture.viewportName,
      ctx.build.gitBranch,
      what.snapshotId,
      what.screenshot,
      what.now.infraHash,
      {
        ...what.options,
        fingerprint: what.now.json,
        capturingBuild: { id: ctx.build.id, generation: ctx.build.captureGeneration },
      },
    );
  } catch (error) {
    if (!(error instanceof BaselinePromotionRefused)) {
      throw error;
    }
    ctx.logger?.info(
      { buildId: ctx.build.id, storyId: what.capture.story.id, reason: error.message },
      "baseline not promoted: the build was cancelled or retried",
    );
  }
}

/** Default-branch builds are authoritative: the captured screenshot becomes the baseline. */
export async function upsertDefaultBaseline(
  ctx: CaptureContext,
  snapshotId: string,
  capture: RenderedSnapshot,
  screenshot: string,
  now: CaptureFingerprint,
): Promise<void> {
  await promoteBaseline(ctx, {
    snapshotId,
    capture,
    screenshot,
    now,
    options: { mode: modeJsonOf(capture.viewport), browser: browserOf(capture) },
  });
}

/** Write a baseline's missing or widened fingerprint; a concurrent write wins and is skipped. */
export async function backfillBaselineFingerprint(
  ctx: CaptureContext,
  baseline: Baseline,
  target: CaptureFingerprint,
): Promise<void> {
  await unlessMoved(ctx, baseline, async (baselines) => {
    await baselines.backfillFingerprint(baseline, target.infraHash, target.json);
  });
}

/**
 * A baseline made by an earlier run of this same build names a snapshot this run has replaced. When
 * the new capture is the same image, the baseline names the new snapshot, so what is read through it
 * (the accessibility findings an inherited snapshot shows) is still found. A different image within
 * the threshold is not the baseline's source, and the link stays unresolved.
 */
export async function relinkOwnBaseline(
  ctx: CaptureContext,
  baseline: Baseline,
  snapshot: Snapshot,
): Promise<void> {
  if (
    baseline.sourceBuildId === ctx.build.id &&
    baseline.snapshotId !== snapshot.id &&
    baseline.screenshotPath === snapshot.screenshotPath
  ) {
    await unlessMoved(ctx, baseline, async (baselines) => {
      await baselines.relinkSnapshot(baseline, snapshot.id);
    });
  }
}

/** Annotate a baseline; a concurrent write to it wins and the annotation is skipped. */
async function unlessMoved(
  ctx: CaptureContext,
  baseline: Baseline,
  annotate: (baselines: BaselineModel) => Promise<void>,
): Promise<void> {
  try {
    await annotate(new BaselineModel(ctx.db, ctx.tables, ctx.storage, ctx.secret));
  } catch (error) {
    if (!(error instanceof BaselineWriteConflict || error instanceof ReferenceGenerationConflict))
      throw error;
    ctx.logger?.debug(
      { err: error, baselineId: baseline.id },
      "skipped baseline annotation after concurrent write",
    );
  }
}

/**
 * After a default-branch diff: a failed diff moves the baseline to the new screenshot; a passing
 * one backfills the fingerprint when it was missing or had components the capture now reports.
 */
export async function refreshDefaultBaseline(
  ctx: CaptureContext,
  moved: {
    snapshotId: string;
    capture: RenderedSnapshot;
    screenshot: string;
    baseline: Baseline;
    target: CaptureFingerprint;
    passed: boolean;
  },
): Promise<void> {
  const { snapshotId, capture, screenshot, baseline, target } = moved;
  if (!moved.passed) {
    await upsertDefaultBaseline(ctx, snapshotId, capture, screenshot, target);
  } else if (!baseline.fingerprint || baseline.infraHash !== target.infraHash) {
    await backfillBaselineFingerprint(ctx, baseline, target);
  }
}
