import { describe, expect, it } from "vitest";
import { pollDelaySeconds } from "./build-diff-insight.tsx";

const START = "2026-12-05T10:00:00.000Z";
const at = (seconds: number): number => Date.parse(START) + seconds * 1000;

describe("pollDelaySeconds", () => {
  it("starts at 3 seconds", () => {
    expect(pollDelaySeconds(START, at(0))).toBe(3);
    expect(pollDelaySeconds(null)).toBe(3);
  });

  it("adds a second for every 10 seconds the work has been running", () => {
    expect(pollDelaySeconds(START, at(25))).toBe(5);
  });

  it("backs off to 10 seconds and no further", () => {
    expect(pollDelaySeconds(START, at(70))).toBe(10);
    expect(pollDelaySeconds(START, at(3600))).toBe(10);
  });

  it("treats a start in the future or an unreadable one as just started", () => {
    expect(pollDelaySeconds(START, at(-30))).toBe(3);
    expect(pollDelaySeconds("not a date", at(100))).toBe(3);
  });
});
