import { describe, expect, it } from "vitest";
import type { Baseline } from "../schema/baseline.ts";
import {
  CONTEXT_VIEWPORT,
  renderedOf,
  solidPng,
  storyEntry,
} from "../test-helpers/capture-context.ts";
import {
  baselineFingerprintOf,
  captureFingerprintOf,
  environmentChange,
  fingerprintOf,
} from "./capture-fingerprint.ts";
import { buildFingerprint } from "./fingerprint.ts";

const env = (browserVersion: string) => ({
  browserVersion,
  platform: "linux",
  deviceScaleFactor: 1,
  fontsHash: "f",
});

function captureWith(browserVersion?: string) {
  return {
    ...renderedOf(storyEntry("a"), solidPng(2, 2, [0, 0, 0])),
    ...(browserVersion ? { environment: env(browserVersion) } : {}),
  };
}

function baselineOf(fingerprint: string | null): Baseline {
  return { id: "bl", fingerprint, infraHash: null } as unknown as Baseline;
}

describe("fingerprintOf", () => {
  it("stores the fingerprint with its hash and JSON", () => {
    const now = fingerprintOf(captureWith("1"), CONTEXT_VIEWPORT);
    expect(now.fingerprint.engine).toBe("chromium");
    expect(now.infraHash).toMatch(/^[0-9a-f]+$/u);
    expect(JSON.parse(now.json)).toEqual(now.fingerprint);
  });
});

describe("environmentChange", () => {
  it("is null for a baseline from before fingerprints", () => {
    const now = fingerprintOf(captureWith("2"), CONTEXT_VIEWPORT);
    expect(environmentChange(baselineOf(null), now)).toBeNull();
  });

  it("is null when nothing changed", () => {
    const now = fingerprintOf(captureWith("1"), CONTEXT_VIEWPORT);
    expect(environmentChange(baselineOf(now.json), now)).toBeNull();
  });

  it("names the components that changed", () => {
    const before = fingerprintOf(captureWith("1"), CONTEXT_VIEWPORT);
    const now = fingerprintOf(captureWith("2"), CONTEXT_VIEWPORT);
    const change = environmentChange(baselineOf(before.json), now);
    expect(change?.changed).toEqual(["browserVersion"]);
    expect(change?.to).toEqual(now.fingerprint);
  });

  it("is not a change when the capture did not measure a component", () => {
    const before = fingerprintOf(captureWith("1"), CONTEXT_VIEWPORT);
    const now = fingerprintOf(captureWith(), CONTEXT_VIEWPORT);
    expect(environmentChange(baselineOf(before.json), now)).toBeNull();
  });
});

describe("baselineFingerprintOf", () => {
  it("keeps the components the capture did not report", () => {
    const before = fingerprintOf(captureWith("1"), CONTEXT_VIEWPORT);
    const now = fingerprintOf(captureWith(), CONTEXT_VIEWPORT);
    const target = baselineFingerprintOf(baselineOf(before.json), now);
    expect(target.fingerprint.browserVersion).toBe("1");
  });

  it("is the capture's own fingerprint for a baseline with none", () => {
    const now = fingerprintOf(captureWith("1"), CONTEXT_VIEWPORT);
    expect(baselineFingerprintOf(baselineOf(null), now).infraHash).toBe(
      captureFingerprintOf(buildFingerprint("chromium", CONTEXT_VIEWPORT, env("1"))).infraHash,
    );
  });
});
