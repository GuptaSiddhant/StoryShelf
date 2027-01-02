import { emitAttemptLog } from "../models/capture-attempt.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { mapLimit } from "../utils/map-limit.ts";
import type { InheritedStory } from "./affected.ts";
import { browserOf, modeJsonOf } from "./capture-targets.ts";
import { freezeComparison, sourceSnapshotId } from "./comparison-reference.ts";
import { inheritedA11yJson } from "./inherited-a11y.ts";
import { PERSIST_CONCURRENCY, type CaptureContext } from "./pipeline-context.ts";

/** Persist the inherited snapshots (stories reusing their baseline); returns the story ids that failed. */
export async function persistInherited(ctx: CaptureContext): Promise<ReadonlySet<string>> {
  const outcomes = await mapLimit(ctx.inherited ?? [], PERSIST_CONCURRENCY, async (inherited) => {
    const failed = await tryPersistInherited(ctx, inherited);
    ctx.progress?.();
    return failed;
  });
  return new Set(outcomes.filter((id): id is string => id !== null));
}

/** Persist one inherited snapshot; returns the story id on failure. */
async function tryPersistInherited(
  ctx: CaptureContext,
  inherited: InheritedStory,
): Promise<string | null> {
  try {
    await persistInheritedSnapshot(ctx, inherited);
    return null;
  } catch (error) {
    if (error instanceof JobAbortedError) throw error;
    ctx.logger?.error(
      { storyId: inherited.story.id, viewport: inherited.viewport.name, err: error },
      "inherit failed for story",
    );
    await emitAttemptLog(ctx.recordLog, ctx.logger, "error", "inherit failed for story", {
      storyId: inherited.story.id,
      viewport: inherited.viewport.name,
    });
    return inherited.story.id;
  }
}

/** The story, viewport and baseline fields an inherited snapshot copies; it is unchanged by construction. */
function inheritedFields(inherited: InheritedStory): {
  storyId: string;
  storyName: string;
  storyTitle: string;
  storyImportPath: string;
  designUrl: string | null;
  viewportName: string;
  viewportWidth: number;
  viewportHeight: number;
  screenshotPath: string;
  infraHash: string | null | undefined;
  mode: string | null;
  inherited: true;
  sourceBuildId: string | null;
  baselineId: string;
  baselineVersion: string;
} {
  return {
    storyId: inherited.story.id,
    storyName: inherited.story.name,
    storyTitle: inherited.story.title,
    storyImportPath: inherited.story.importPath ?? "",
    designUrl: inherited.story.designUrl ?? null,
    viewportName: inherited.viewport.name,
    viewportWidth: inherited.viewport.width,
    viewportHeight: inherited.viewport.height,
    screenshotPath: inherited.baseline.screenshotPath,
    // Nothing rendered, so there is no new fingerprint: the snapshot carries the baseline's.
    infraHash: inherited.baseline.infraHash,
    mode: modeJsonOf(inherited.viewport),
    inherited: true,
    sourceBuildId: inherited.baseline.sourceBuildId ?? null,
    baselineId: inherited.baseline.id,
    baselineVersion: inherited.baseline.updatedAt,
  };
}

/** Create an unchanged snapshot reusing the baseline screenshot. */
async function persistInheritedSnapshot(
  ctx: CaptureContext,
  inherited: InheritedStory,
): Promise<void> {
  const browser = browserOf(inherited);
  const sourceId = await sourceSnapshotId(ctx.db, inherited.baseline);
  const comparison = await freezeComparison(
    ctx.storage,
    ctx.project.id,
    ctx.build.id,
    inherited.baseline,
    {
      defaultBranch: ctx.project.gitDefaultBranch,
      mode: modeJsonOf(inherited.viewport),
      target: browser,
      width: inherited.viewport.width,
      height: inherited.viewport.height,
      captureFingerprint: inherited.baseline.fingerprint ?? null,
      sourceSnapshotId: sourceId,
    },
  );
  await new SnapshotModel(ctx.db, ctx.tables, ctx.hold).create(ctx.project.id, ctx.build.id, {
    ...comparison,
    browser,
    a11yViolations: await inheritedA11yJson(ctx.db, ctx.tables, {
      snapshotId: sourceId,
      buildId: inherited.baseline.sourceBuildId,
    }),
    ...inheritedFields(inherited),
    status: "unchanged",
    diffPixels: 0,
    diffRatio: 0,
    diffPassed: true,
  });
}
