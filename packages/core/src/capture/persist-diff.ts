import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { Viewport } from "../adapters/story-source.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import type { Baseline } from "../schema/baseline.ts";
import type { SnapshotStatus } from "../types.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { diffPath } from "../utils/paths.ts";
import {
  backfillBaselineFingerprint,
  refreshDefaultBaseline,
  relinkOwnBaseline,
  upsertDefaultBaseline,
} from "./baseline-promotion.ts";
import { baselineFingerprintOf, type CaptureFingerprint } from "./capture-fingerprint.ts";
import { a11yJsonOf, browserOf, modeJsonOf } from "./capture-targets.ts";
import { diffStoredScreenshots, writeDiffOverlay } from "./diff-record.ts";
import type { EnvironmentChange } from "./fingerprint.ts";
import type { CaptureContext } from "./pipeline-context.ts";

/** A capture that has a baseline to compare against, with its comparison reference already frozen. */
export interface BaselineCapture {
  ctx: CaptureContext;
  capture: RenderedSnapshot;
  viewport: Viewport;
  screenshot: string;
  baseline: Baseline;
  now: CaptureFingerprint;
  change: EnvironmentChange | null;
  comparison: { comparisonImagePath: string; comparisonMetadata: string };
  /** The baseline bytes frozen as the comparison reference, still in memory. */
  image: Buffer;
}

/** Snapshot status after diffing: default-branch changes are auto-approved, not queued for review. */
export function diffStatus(passed: boolean, isDefault: boolean): SnapshotStatus {
  if (passed) {
    return "unchanged";
  }
  return isDefault ? "approved" : "changed";
}

function snapshotInput(input: BaselineCapture): Parameters<SnapshotModel["create"]>[2] {
  const { capture, viewport, screenshot, baseline, now } = input;
  return {
    browser: browserOf(capture),
    durationMs: capture.durationMs ?? null,
    a11yViolations: a11yJsonOf(capture),
    storyId: capture.story.id,
    storyName: capture.story.name,
    storyTitle: capture.story.title,
    storyImportPath: capture.story.importPath ?? "",
    designUrl: capture.story.designUrl ?? null,
    viewportName: capture.viewportName,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    screenshotPath: screenshot,
    infraHash: now.infraHash,
    mode: modeJsonOf(viewport),
    baselineId: baseline.id,
    baselineVersion: baseline.updatedAt,
    ...input.comparison,
  };
}

/** The diff fields of a snapshot row; all null when nothing was compared. */
interface DiffFields {
  diffPath: string | null;
  diffPixels: number | null;
  diffRatio: number | null;
  diffPassed: boolean | null;
}

const NOT_COMPARED: DiffFields = {
  diffPath: null,
  diffPixels: null,
  diffRatio: null,
  diffPassed: null,
};

/** Diff the capture against its frozen baseline image and store the overlay. */
async function compareWithBaseline(input: BaselineCapture): Promise<DiffFields> {
  const { ctx, capture, screenshot, baseline } = input;
  const result = await diffStoredScreenshots(
    ctx,
    ctx.project,
    baseline.screenshotPath === screenshot ? screenshot : input.comparison.comparisonImagePath,
    screenshot,
    capture.story.parameters?.diffThreshold,
    { baseline: input.image, ...capturedBytes(capture) },
  );
  const path = diffPath(
    ctx.project.id,
    ctx.build.id,
    capture.story.id,
    capture.viewportName,
    browserOf(capture),
  );
  return {
    diffPath: await writeDiffOverlay(ctx.storage, path, result, result.passed),
    diffPixels: result.diffPixels,
    diffRatio: result.diffRatio,
    diffPassed: result.passed,
  };
}

/** The same comparison for a migration, which it only informs: a failure is "not compared". */
async function compareMigration(input: BaselineCapture): Promise<DiffFields> {
  try {
    return await compareWithBaseline(input);
  } catch (error) {
    if (error instanceof JobAbortedError) throw error;
    input.ctx.logger?.warn(
      { err: error, storyId: input.capture.story.id, viewport: input.viewport.name },
      "could not compare the images of an environment migration",
    );
    return NOT_COMPARED;
  }
}

/**
 * The default branch's capture environment changed (browser build, fonts, platform, scale): the
 * same code may render differently, so a difference is no verdict. The snapshot is accepted and its
 * screenshot becomes the baseline, but the two images are still compared and the row says it is a
 * migration: a regression that landed in the same build can be seen (ADR 0038). The status stays
 * `unchanged` (no new value, ADR 0053); readers go by `envChange.migration`.
 */
export async function persistMigration(
  input: BaselineCapture,
  change: EnvironmentChange,
): Promise<void> {
  const { ctx, capture, viewport, screenshot } = input;
  const snapshots = new SnapshotModel(ctx.db, ctx.tables, ctx.hold);
  const diff = await compareMigration(input);
  const compared = diff !== NOT_COMPARED;
  const snapshot = await snapshots.create(ctx.project.id, ctx.build.id, {
    ...snapshotInput(input),
    envChange: JSON.stringify({ ...change, migration: { compared } }),
    status: "unchanged",
    ...diff,
  });
  const target = baselineFingerprintOf(input.baseline, input.now);
  await upsertDefaultBaseline(ctx, snapshot.id, capture, screenshot, target);
  ctx.logger?.debug(
    { storyId: capture.story.id, viewport: viewport.name, changed: change.changed, compared },
    "capture environment changed; baseline migrated",
  );
}

/** The capture's bytes when the renderer returned them (empty once the orchestrator stored them). */
export function capturedBytes(capture: RenderedSnapshot): { current?: Buffer } {
  return !capture.storedPath && capture.screenshot.length > 0
    ? { current: capture.screenshot }
    : {};
}

/**
 * A branch baseline approved from a first capture has the environment hash but no fingerprint, and
 * only the default branch would fill it. An equal hash on the build's own branch proves it is the
 * same environment. Records that fact only: the baseline's image and source stay (#1717).
 */
async function backfillOwnBaseline(input: BaselineCapture): Promise<void> {
  const { ctx, baseline, now } = input;
  if (
    baseline.branch === ctx.build.gitBranch &&
    !baseline.fingerprint &&
    baseline.infraHash === now.infraHash
  ) {
    await backfillBaselineFingerprint(ctx, baseline, now);
  }
}

/** Diff against the baseline; a feature-branch environment change rides along as `envChange`. */
export async function persistDiff(input: BaselineCapture): Promise<void> {
  const { ctx, capture, screenshot, baseline, change } = input;
  const diff = await compareWithBaseline(input);
  const passed = diff.diffPassed === true;
  const snapshot = await new SnapshotModel(ctx.db, ctx.tables, ctx.hold).create(
    ctx.project.id,
    ctx.build.id,
    {
      ...snapshotInput(input),
      ...(change ? { envChange: JSON.stringify(change) } : {}),
      status: diffStatus(passed, ctx.build.isDefault),
      ...diff,
    },
  );
  await relinkOwnBaseline(ctx, baseline, snapshot);
  if (ctx.build.isDefault) {
    const target = baselineFingerprintOf(baseline, input.now);
    await refreshDefaultBaseline(ctx, {
      snapshotId: snapshot.id,
      capture,
      screenshot,
      baseline,
      target,
      passed,
    });
  } else {
    await backfillOwnBaseline(input);
  }
}
