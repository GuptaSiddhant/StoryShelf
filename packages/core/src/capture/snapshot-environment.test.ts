import { describe, expect, it } from "vitest";
import { buildFingerprint, fingerprintHash, type Fingerprint } from "./fingerprint.ts";
import { snapshotEnvironment } from "./snapshot-environment.ts";

const measured = (browserVersion: string): Fingerprint =>
  buildFingerprint(
    "chromium",
    { name: "desktop", width: 1280, height: 720 },
    { browserVersion, platform: "linux-x64", deviceScaleFactor: 1, fontsHash: "fonts" },
  );

const OWN = measured("157");
const OTHER = measured("151");

const metadata = (capture: Fingerprint | null, baseline: Fingerprint | null): string =>
  JSON.stringify({
    version: 1,
    baselineId: "bl",
    baselineVersion: "2026-01-01T00:00:00.000Z",
    branch: "main",
    defaultBranch: true,
    sourceBuildId: null,
    sourceSnapshotId: null,
    imageSha256: "a".repeat(64),
    baselineFingerprint: baseline ? JSON.stringify(baseline) : null,
    captureFingerprint: capture ? JSON.stringify(capture) : null,
    mode: null,
    target: "chromium",
    width: 1280,
    height: 720,
  });

const row = (
  fields: Partial<Parameters<typeof snapshotEnvironment>[0]> = {},
): Parameters<typeof snapshotEnvironment>[0] => ({
  infraHash: fingerprintHash(OWN),
  envChange: null,
  comparisonMetadata: null,
  ...fields,
});

const known = { infraHash: fingerprintHash(OWN), fingerprint: JSON.stringify(OWN) };
const unknown = { infraHash: fingerprintHash(OWN), fingerprint: null };

describe("snapshotEnvironment", () => {
  it("takes the capture's fingerprint frozen with the comparison", () => {
    expect(snapshotEnvironment(row({ comparisonMetadata: metadata(OWN, OTHER) }))).toEqual(known);
  });

  it("takes the environment change's `to` for a row without that reference", () => {
    const envChange = JSON.stringify({ changed: ["browserVersion"], from: OTHER, to: OWN });
    expect(snapshotEnvironment(row({ envChange }))).toEqual(known);
  });

  it("reads `to` from a migrated row's envChange too", () => {
    const change = { changed: ["browserVersion"], from: OTHER, to: OWN };
    const envChange = JSON.stringify({ ...change, migration: { compared: true } });
    expect(snapshotEnvironment(row({ envChange }))).toEqual(known);
  });

  it("takes the compared baseline's fingerprint only when it hashes to the snapshot's", () => {
    expect(snapshotEnvironment(row({ comparisonMetadata: metadata(null, OWN) }))).toEqual(known);
    expect(snapshotEnvironment(row({ comparisonMetadata: metadata(null, OTHER) }))).toEqual(
      unknown,
    );
  });

  it("is unknown for a capture that had nothing to compare with", () => {
    expect(snapshotEnvironment(row())).toEqual(unknown);
  });

  it("is unknown, not a throw, for unreadable records", () => {
    for (const envChange of ["{", "{}", '{"to":{"engine":"chromium","viewport":{}}}']) {
      expect(snapshotEnvironment(row({ envChange }))).toEqual(unknown);
    }
  });

  it("knows nothing of a row without a hash", () => {
    const old = row({ infraHash: null, comparisonMetadata: metadata(OWN, OWN) });
    expect(snapshotEnvironment(old)).toEqual({ infraHash: null, fingerprint: null });
  });
});
