/** What a stored snapshot knows about the environment that rendered its image. */
import type { Snapshot } from "../schema/snapshot.ts";
import { parseComparisonReference } from "./comparison-reference.ts";
import { fingerprintHash, parseFingerprint } from "./fingerprint.ts";

/** The environment to record with a snapshot's image; null is unknown. */
export interface SnapshotEnvironment {
  infraHash: string | null;
  /** JSON `Fingerprint` behind `infraHash`. */
  fingerprint: string | null;
}

/**
 * The environment of a snapshot's own image, for a baseline made from it. The row stores the hash;
 * the components behind it are whichever of the fingerprints it carries hashes to exactly that: its
 * capture's, its environment change's `to`, or the compared baseline's (same hash, so the same
 * environment). An inherited row carries the environment of the build that rendered it. When none
 * matches the components are unknown, never taken from the baseline being replaced.
 */
export function snapshotEnvironment(
  snapshot: Pick<Snapshot, "infraHash" | "envChange"> &
    Partial<Pick<Snapshot, "comparisonMetadata">>,
): SnapshotEnvironment {
  const infraHash = snapshot.infraHash ?? null;
  const reference = parseComparisonReference(snapshot.comparisonMetadata);
  const recorded = [
    reference?.captureFingerprint,
    changedTo(snapshot.envChange),
    reference?.baselineFingerprint,
  ];
  const fingerprint = recorded.find((raw) => hashOf(raw) === infraHash) ?? null;
  return { infraHash, fingerprint };
}

function hashOf(raw: string | null | undefined): string | undefined {
  const fingerprint = parseFingerprint(raw);
  return fingerprint?.sizing ? fingerprintHash(fingerprint) : undefined;
}

/** The `to` fingerprint of a stored `envChange`, as JSON. */
function changedTo(envChange: string | null | undefined): string | null {
  if (!envChange) return null;
  try {
    const { to } = JSON.parse(envChange) as { to?: unknown };
    return to ? JSON.stringify(to) : null;
  } catch {
    return null;
  }
}
