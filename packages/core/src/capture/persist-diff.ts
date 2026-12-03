import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { Viewport } from "../adapters/story-source.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import type { Baseline } from "../schema/baseline.ts";
import type { SnapshotStatus } from "../types.ts";
import { diffPath } from "../utils/paths.ts";
import { refreshDefaultBaseline, upsertDefaultBaseline } from "./baseline-promotion.ts";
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

/**
 * The default branch's capture environment changed (browser build, fonts, platform, scale): pixels
 * would differ with no code change, so no diff is computed. The snapshot is accepted, records what
 * changed, and the new screenshot becomes the baseline.
 */
export async function persistMigration(
  input: BaselineCapture,
  change: EnvironmentChange,
): Promise<void> {
  const { ctx, capture, viewport, screenshot } = input;
  const snapshots = new SnapshotModel(ctx.db, ctx.tables);
  const snapshot = await snapshots.create(ctx.project.id, ctx.build.id, {
    ...snapshotInput(input),
    envChange: JSON.stringify(change),
    status: "unchanged",
    diffPixels: 0,
    diffRatio: 0,
    diffPassed: true,
  });
  const target = baselineFingerprintOf(input.baseline, input.now);
  await upsertDefaultBaseline(ctx, snapshot.id, capture, screenshot, target);
  ctx.logger?.debug(
    { storyId: capture.story.id, viewport: viewport.name, changed: change.changed },
    "capture environment changed; accepted without a diff",
  );
}

/** The capture's bytes when the renderer returned them (empty once the orchestrator stored them). */
export function capturedBytes(capture: RenderedSnapshot): { current?: Buffer } {
  return !capture.storedPath && capture.screenshot?.length > 0
    ? { current: capture.screenshot }
    : {};
}

/** Diff against the baseline; a feature-branch environment change rides along as `envChange`. */
export async function persistDiff(input: BaselineCapture): Promise<void> {
  const { ctx, capture, screenshot, baseline, change } = input;
  const result = await diffStoredScreenshots(
    ctx,
    ctx.project,
    baseline.screenshotPath === screenshot ? screenshot : input.comparison.comparisonImagePath,
    screenshot,
    capture.story.parameters?.diffThreshold,
    { baseline: input.image, ...capturedBytes(capture) },
  );
  const diff = diffPath(
    ctx.project.id,
    ctx.build.id,
    capture.story.id,
    capture.viewportName,
    browserOf(capture),
  );
  const overlay = await writeDiffOverlay(ctx.storage, diff, result, result.passed);
  const snapshot = await new SnapshotModel(ctx.db, ctx.tables).create(
    ctx.project.id,
    ctx.build.id,
    {
      ...snapshotInput(input),
      ...(change ? { envChange: JSON.stringify(change) } : {}),
      status: diffStatus(result.passed, ctx.build.isDefault),
      diffPath: overlay,
      diffPixels: result.diffPixels,
      diffRatio: result.diffRatio,
      diffPassed: result.passed,
    },
  );
  if (ctx.build.isDefault) {
    const target = baselineFingerprintOf(baseline, input.now);
    await refreshDefaultBaseline(ctx, {
      snapshotId: snapshot.id,
      capture,
      screenshot,
      baseline,
      target,
      passed: result.passed,
    });
  }
}
