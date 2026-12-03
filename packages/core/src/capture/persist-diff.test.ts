import { describe, expect, it } from "vitest";
import { renderedOf, solidPng, storyEntry } from "../test-helpers/capture-context.ts";
import { capturedBytes, diffStatus } from "./persist-diff.ts";

describe("diffStatus", () => {
  it.each([
    [true, true, "unchanged"],
    [true, false, "unchanged"],
    [false, true, "approved"],
    [false, false, "changed"],
  ] as const)("passed=%s isDefault=%s -> %s", (passed, isDefault, expected) => {
    expect(diffStatus(passed, isDefault)).toBe(expected);
  });
});

describe("capturedBytes", () => {
  const shot = solidPng(2, 2, [1, 2, 3]);

  it("hands over the renderer's bytes", () => {
    expect(capturedBytes(renderedOf(storyEntry("a"), shot)).current).toBe(shot);
  });

  it("hands over nothing once the orchestrator stored the screenshot", () => {
    const stored = { ...renderedOf(storyEntry("a"), Buffer.alloc(0)), storedPath: "/s.png" };
    expect(capturedBytes(stored)).toEqual({});
    expect(capturedBytes({ ...renderedOf(storyEntry("a"), shot), storedPath: "/s.png" })).toEqual(
      {},
    );
  });
});
