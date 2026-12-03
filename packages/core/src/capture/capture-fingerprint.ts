import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { Viewport } from "../adapters/story-source.ts";
import type { Baseline } from "../schema/baseline.ts";
import { browserOf } from "./capture-targets.ts";
import {
  buildFingerprint,
  changedFields,
  fingerprintHash,
  mergeFingerprint,
  parseFingerprint,
  unknownFields,
  type EnvironmentChange,
  type Fingerprint,
} from "./fingerprint.ts";

/** A capture's fingerprint: its components, their hash (stored as `infraHash`), and the stored JSON. */
export interface CaptureFingerprint {
  fingerprint: Fingerprint;
  infraHash: string;
  json: string;
}

export function fingerprintOf(capture: RenderedSnapshot, viewport: Viewport): CaptureFingerprint {
  return captureFingerprintOf(buildFingerprint(browserOf(capture), viewport, capture.environment));
}

/** A fingerprint as stored: its hash (the `infraHash`) and JSON. */
export function captureFingerprintOf(fingerprint: Fingerprint): CaptureFingerprint {
  return {
    fingerprint,
    infraHash: fingerprintHash(fingerprint),
    json: JSON.stringify(fingerprint),
  };
}

/** The fingerprint to write on the baseline: the capture's, keeping components it did not report. */
export function baselineFingerprintOf(
  baseline: Baseline,
  now: CaptureFingerprint,
): CaptureFingerprint {
  const earlier = parseFingerprint(baseline.fingerprint);
  return captureFingerprintOf(mergeFingerprint(earlier, now.fingerprint));
}

/**
 * What changed in the capture environment since the baseline was recorded, or null when nothing
 * did. Compared component by component, only where both sides report a value: a capture with no
 * environment (spooled before a browser crash) is unknown, not a change. A baseline from before
 * fingerprints cannot be compared, so it is never reported as changed; it is backfilled instead.
 */
export function environmentChange(
  baseline: Baseline,
  now: CaptureFingerprint,
): EnvironmentChange | null {
  const from = parseFingerprint(baseline.fingerprint);
  if (!from) {
    return null;
  }
  const changed = changedFields(from, now.fingerprint);
  const unknown = unknownFields(from, now.fingerprint);
  if (changed.length === 0 && unknown.length === 0) {
    return null;
  }
  return {
    changed,
    ...(unknown.length > 0 ? { unknown } : {}),
    from,
    to: now.fingerprint,
  };
}
