/**
 * The one previous image a baseline keeps across an environment migration (ADR 0038). It lives in
 * the baseline's own row, so the swap is one update, and deleting the baseline releases it.
 */
import type { Baseline } from "../schema/baseline.ts";

/** What a baseline kept of the image its last environment migration replaced. */
export interface PreviousBaseline {
  screenshotPath: string;
  /** JSON `Fingerprint` the image was accepted with; null when none was stored. */
  fingerprint: string | null;
  snapshotId: string | null;
  /** The build that rendered it. Nothing pins that build: look it up before offering a replay. */
  sourceBuildId: string | null;
  /** When the migration replaced it. */
  migratedAt: string;
}

/** The columns of the previous slot. */
export type PreviousSlot = Required<
  Pick<
    Baseline,
    | "previousScreenshotPath"
    | "previousFingerprint"
    | "previousSnapshotId"
    | "previousSourceBuildId"
    | "environmentMigratedAt"
  >
>;

/** The previous image of a baseline, or null when no environment migration kept one. */
export function previousBaselineOf(baseline: Baseline): PreviousBaseline | null {
  if (!baseline.previousScreenshotPath || !baseline.environmentMigratedAt) {
    return null;
  }
  return {
    screenshotPath: baseline.previousScreenshotPath,
    fingerprint: baseline.previousFingerprint ?? null,
    snapshotId: baseline.previousSnapshotId ?? null,
    sourceBuildId: baseline.previousSourceBuildId ?? null,
    migratedAt: baseline.environmentMigratedAt,
  };
}

/**
 * The slot that keeps `replaced` when a migration moves the baseline at `migratedAt`. Everything is
 * copied as recorded: a source or fingerprint the baseline did not know stays unknown.
 */
export function previousSlotOf(
  replaced: Baseline,
  screenshotPath: string,
  migratedAt: string,
): PreviousSlot {
  return {
    previousScreenshotPath: screenshotPath,
    previousFingerprint: replaced.fingerprint ?? null,
    previousSnapshotId: replaced.snapshotId ?? null,
    previousSourceBuildId: replaced.sourceBuildId ?? null,
    environmentMigratedAt: migratedAt,
  };
}
