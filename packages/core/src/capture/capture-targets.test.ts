import { describe, expect, it } from "vitest";
import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { Viewport } from "../adapters/story-source.ts";
import {
  makeCaptureContext,
  renderedOf,
  solidPng,
  storyEntry,
} from "../test-helpers/capture-context.ts";
import {
  a11yJsonOf,
  allStoryIds,
  browserOf,
  capturesByPhase,
  modeJsonOf,
  primaryBrowser,
  runBrowsers,
  viewportByName,
} from "./capture-targets.ts";

const shot = solidPng(2, 2, [0, 0, 0]);

describe("runBrowsers / primaryBrowser", () => {
  it("defaults to chromium and de-duplicates the listed engines", async () => {
    const ctx = await makeCaptureContext();
    expect(runBrowsers(ctx)).toEqual(["chromium"]);
    expect(runBrowsers({ ...ctx, browsers: ["firefox", "chromium", "firefox"] })).toEqual([
      "firefox",
      "chromium",
    ]);
    expect(primaryBrowser({ ...ctx, browsers: ["firefox", "chromium"] })).toBe("firefox");
    expect(runBrowsers({ ...ctx, browsers: [] })).toEqual(["chromium"]);
  });

  it("reads a capture's engine, chromium when absent", () => {
    expect(browserOf({})).toBe("chromium");
    expect(browserOf({ browser: "webkit" })).toBe("webkit");
  });
});

describe("capturesByPhase", () => {
  it("runs the primary engine first, then every other engine together", async () => {
    const captures: RenderedSnapshot[] = [
      { ...renderedOf(storyEntry("a"), shot), browser: "firefox" },
      { ...renderedOf(storyEntry("b"), shot), browser: "chromium" },
      { ...renderedOf(storyEntry("c"), shot), browser: "webkit" },
    ];
    const ctx = await makeCaptureContext({ captures });
    const phases = capturesByPhase({ ...ctx, browsers: ["chromium", "firefox", "webkit"] });
    expect(phases.map((group) => group.map((capture) => capture.story.id))).toEqual([
      ["b"],
      ["a", "c"],
    ]);
  });

  it("is one phase when only the primary engine captured", async () => {
    const ctx = await makeCaptureContext({ captures: [renderedOf(storyEntry("a"), shot)] });
    expect(capturesByPhase(ctx)).toHaveLength(1);
  });
});

describe("snapshot column helpers", () => {
  it("stores axe violations as JSON, null when none", () => {
    expect(a11yJsonOf({})).toBeNull();
    expect(a11yJsonOf({ a11y: [] })).toBeNull();
    expect(a11yJsonOf({ a11y: ["x"] })).toBe('["x"]');
  });

  it("stores a mode's globals, null for a plain viewport", () => {
    const none = undefined as Viewport | undefined;
    expect(modeJsonOf(none)).toBeNull();
    expect(modeJsonOf({ name: "m", width: 1, height: 1 })).toBeNull();
    expect(modeJsonOf({ name: "m", width: 1, height: 1, globals: { theme: "dark" } })).toBe(
      '{"theme":"dark"}',
    );
  });

  it("falls back to a zero-sized viewport the project does not list", async () => {
    const ctx = await makeCaptureContext();
    expect(viewportByName(ctx, "mobile").width).toBe(320);
    expect(viewportByName(ctx, "extra")).toEqual({ name: "extra", width: 0, height: 0 });
  });
});

describe("allStoryIds", () => {
  it("covers rendered and inherited stories once each", async () => {
    const ctx = await makeCaptureContext({
      captures: [renderedOf(storyEntry("a"), shot), renderedOf(storyEntry("a"), shot)],
    });
    const inherited = [
      { story: storyEntry("b"), viewport: ctx.viewports[0]!, baseline: {} as never },
    ];
    expect(allStoryIds({ ...ctx, inherited })).toEqual(new Set(["a", "b"]));
  });
});
