import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { Viewport } from "../adapters/story-source.ts";
import { NO_BASELINE } from "../models/baseline-status.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import type { Baseline } from "../schema/baseline.ts";
import { storeScreenshot } from "../utils/screenshot-store.ts";
import { promoteBaseline } from "./baseline-promotion.ts";
import { bootstrapAccepts, resolveBaseline } from "./baseline-resolution.ts";
import { environmentChange, fingerprintOf } from "./capture-fingerprint.ts";
import { a11yJsonOf, browserOf, modeJsonOf, viewportByName } from "./capture-targets.ts";
import { freezeComparisonWithImage, sourceSnapshotId } from "./comparison-reference.ts";
import { assertScreenshotBuffer } from "./guards.ts";
import { persistDiff, persistMigration } from "./persist-diff.ts";
import type { CaptureContext } from "./pipeline-context.ts";

/** Persist one rendered capture: store its screenshot, then record it against its baseline (or none). */
export async function persistSnapshot(
  ctx: CaptureContext,
  capture: RenderedSnapshot,
): Promise<void> {
  const viewport = capture.viewport ?? viewportByName(ctx, capture.viewportName);
  const browser = browserOf(capture);
  const screenshot = await screenshotLocation(ctx, capture);

  const baseline = await resolveBaseline(ctx, capture.story.id, capture.viewportName, browser);
  if (!baseline) {
    await createWithoutBaseline(ctx, capture, viewport, screenshot);
    return;
  }
  await createWithBaseline(ctx, capture, viewport, screenshot, baseline);
}

/** Where the capture's screenshot lives: already stored by the orchestrator, or stored now. */
async function screenshotLocation(ctx: CaptureContext, capture: RenderedSnapshot): Promise<string> {
  if (capture.storedPath) {
    return capture.storedPath;
  }
  assertScreenshotBuffer(capture.screenshot);
  return await storeScreenshot(ctx.storage, ctx.project.id, capture.screenshot);
}

async function createWithoutBaseline(
  ctx: CaptureContext,
  capture: RenderedSnapshot,
  viewport: Viewport,
  screenshot: string,
): Promise<void> {
  const snapshots = new SnapshotModel(ctx.db, ctx.tables, ctx.hold);
  const browser = browserOf(capture);
  const accepted = ctx.build.isDefault || (await bootstrapAccepts(ctx, capture));
  const status = accepted ? "approved" : "new";
  const now = fingerprintOf(capture, viewport);
  const snapshot = await snapshots.create(ctx.project.id, ctx.build.id, {
    browser,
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
    baselineVersion: NO_BASELINE,
    status,
  });

  if (accepted) {
    await promoteBaseline(ctx, {
      snapshotId: snapshot.id,
      capture,
      screenshot,
      now,
      options: { mode: modeJsonOf(viewport), browser },
    });
  }
}

/**
 * A changed environment migrates the baseline without a diff only on the default branch, which is
 * authoritative and auto-approves its own changes anyway. A feature branch still diffs: a real
 * change is reported as `changed` with the environment change attached, never auto-accepted.
 */
async function createWithBaseline(
  ctx: CaptureContext,
  capture: RenderedSnapshot,
  viewport: Viewport,
  screenshot: string,
  baseline: Baseline,
): Promise<void> {
  const now = fingerprintOf(capture, viewport);
  const change = environmentChange(baseline, now);
  const { image, ...comparison } = await freezeComparisonWithImage(
    ctx.storage,
    ctx.project.id,
    ctx.build.id,
    baseline,
    {
      defaultBranch: ctx.project.gitDefaultBranch,
      mode: modeJsonOf(viewport),
      target: browserOf(capture),
      width: viewport.width,
      height: viewport.height,
      captureFingerprint: now.json,
      sourceSnapshotId: await sourceSnapshotId(ctx.db, baseline),
    },
  );
  const input = { ctx, capture, viewport, screenshot, baseline, now, change, comparison, image };
  // Components measured differently across versions are only recorded as unknown, never migrated.
  await (change && change.changed.length > 0 && ctx.build.isDefault
    ? persistMigration(input, change)
    : persistDiff(input));
}
