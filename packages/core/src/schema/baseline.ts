/** A baseline row. */
export interface Baseline {
  id: string;
  projectId: string;
  storyId: string;
  viewportName: string;
  branch: string;
  snapshotId: string | null;
  /** Build that actually rendered this image; null for unknown or imported origins. */
  sourceBuildId?: string | null;
  screenshotPath: string;
  infraHash: string | null;
  /** JSON `Fingerprint` behind `infraHash`; null on baselines recorded before fingerprints. */
  fingerprint: string | null;
  /** Resolved mode definition (JSON) — display/capture only; identity is `viewportName`. */
  mode?: string | null;
  /** Engine the image was captured with. */
  browser?: string;
  /**
   * The image the last environment migration replaced (ADR 0038): one per baseline, kept until the
   * next migration replaces it or the baseline is deleted. Null when no migration kept one.
   */
  previousScreenshotPath?: string | null;
  /** The fingerprint `previousScreenshotPath` was accepted with, as it was stored. */
  previousFingerprint?: string | null;
  /** The snapshot behind the previous image; it may be gone. */
  previousSnapshotId?: string | null;
  /** The build that rendered the previous image. A record, not a pin: the build may be purged. */
  previousSourceBuildId?: string | null;
  /** When the environment migration replaced the previous image. */
  environmentMigratedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}
