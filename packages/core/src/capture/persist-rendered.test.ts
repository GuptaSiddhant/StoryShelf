import { afterEach, describe, expect, it, vi } from "vitest";
import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import {
  makeCaptureContext,
  renderedOf,
  solidPng,
  storyEntry,
} from "../test-helpers/capture-context.ts";
import { createLatch, deferred } from "../test-helpers/index.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { persistRendered } from "./persist-rendered.ts";
import * as persistSnapshotModule from "./persist-snapshot.ts";

const shot = solidPng(2, 2, [0, 0, 0]);

afterEach(() => {
  vi.restoreAllMocks();
});

function failing(ids: string[]) {
  const real = persistSnapshotModule.persistSnapshot;
  return vi
    .spyOn(persistSnapshotModule, "persistSnapshot")
    .mockImplementation(async (ctx, capture) => {
      if (ids.includes(capture.story.id)) throw new Error(`cannot persist ${capture.story.id}`);
      await real(ctx, capture);
    });
}

async function contextFor(ids: string[]) {
  const ctx = await makeCaptureContext({
    captures: ids.map((id) => renderedOf(storyEntry(id), shot)),
  });
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { ctx: { ...ctx, logger: logger as never, progress: vi.fn() }, logger };
}

describe("persistRendered", () => {
  it("persists every capture and reports progress per snapshot", async () => {
    const { ctx } = await contextFor(["a", "b"]);
    const sets = await persistRendered(ctx);
    expect(sets.failed.size).toBe(0);
    expect(await ctx.db.list(ctx.db.tables.snapshots)).toHaveLength(2);
    expect(ctx.progress).toHaveBeenCalledTimes(2);
  });

  it("keeps the render failures it was given", async () => {
    const { ctx } = await contextFor(["a"]);
    const sets = await persistRendered(ctx, new Set(["r"]), new Set(["f"]), new Set(["x"]));
    expect([...sets.failed]).toEqual(["r"]);
    expect([...sets.flaky]).toEqual(["f"]);
    expect([...sets.a11y]).toEqual(["x"]);
  });

  it("marks a story whose persist failed as failed, and persists the others", async () => {
    failing(["bad"]);
    const { ctx, logger } = await contextFor(["bad", "good"]);
    const sets = await persistRendered(ctx);
    expect([...sets.failed]).toEqual(["bad"]);
    expect(await ctx.db.list(ctx.db.tables.snapshots)).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ storyId: "bad", viewport: "mobile" }),
      "capture failed for story",
    );
  });

  it("keeps a flaky or a11y story non-blocking when its persist fails", async () => {
    failing(["flaky", "axe"]);
    const { ctx, logger } = await contextFor(["flaky", "axe"]);
    const sets = await persistRendered(ctx, new Set(), new Set(["flaky"]), new Set(["axe"]));
    expect(sets.failed.size).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ storyId: "flaky" }),
      "capture failed for flaky/a11y story (non-blocking)",
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ storyId: "axe" }),
      "capture failed for flaky/a11y story (non-blocking)",
    );
  });

  it("logs flaky and a11y render failures as non-blocking, but not ones that also failed", async () => {
    const { ctx, logger } = await contextFor([]);
    await persistRendered(ctx, new Set(["both"]), new Set(["f", "both"]), new Set(["x", "f"]));
    expect(logger.warn).toHaveBeenCalledWith({ storyId: "f" }, "flaky story failed (non-blocking)");
    expect(logger.warn).not.toHaveBeenCalledWith(
      { storyId: "both" },
      "flaky story failed (non-blocking)",
    );
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      { storyId: "x" },
      "a11y violations found (non-blocking)",
    );
  });

  it("stops on an abandoned run instead of recording a failure", async () => {
    vi.spyOn(persistSnapshotModule, "persistSnapshot").mockRejectedValue(
      new JobAbortedError("deadline"),
    );
    const { ctx } = await contextFor(["a"]);
    await expect(persistRendered(ctx)).rejects.toBeInstanceOf(JobAbortedError);
  });

  it("finishes the primary engine before starting any other", async () => {
    const events: string[] = [];
    const primaryStarted = deferred();
    const primaryHeld = createLatch();
    const real = persistSnapshotModule.persistSnapshot;
    vi.spyOn(persistSnapshotModule, "persistSnapshot").mockImplementation(async (ctx, capture) => {
      const engine = capture.browser ?? "chromium";
      events.push(`start ${engine}`);
      if (engine === "chromium") {
        primaryStarted.resolve();
        await primaryHeld.wait();
      }
      await real(ctx, capture);
      events.push(`end ${engine}`);
    });
    const base = await makeCaptureContext({ isDefault: false });
    const captures: RenderedSnapshot[] = [
      { ...renderedOf(storyEntry("a"), shot), browser: "firefox" },
      { ...renderedOf(storyEntry("a"), shot), browser: "chromium" },
    ];
    const run = persistRendered({ ...base, captures, browsers: ["chromium", "firefox"] });

    await primaryStarted.promise;
    // Let the event loop turn once: a secondary engine started in parallel would have run by now.
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual(["start chromium"]);

    primaryHeld.open();
    await run;
    expect(events).toEqual(["start chromium", "end chromium", "start firefox", "end firefox"]);
  });
});
