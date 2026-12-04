import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BuildModel } from "../models/build.ts";
import { makeCaptureContext } from "../test-helpers/capture-context.ts";
import { runCapturePhases } from "./capture-phases.ts";
import type { CaptureJobOptions } from "./orchestrator.ts";

const scratch: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    scratch.splice(0).map(async (dir) => await rm(dir, { recursive: true, force: true })),
  );
});

async function setup() {
  const ctx = await makeCaptureContext();
  const scratchDir = await mkdtemp(join(tmpdir(), "phases-"));
  scratch.push(scratchDir);
  const options = {
    db: ctx.db,
    tables: ctx.tables,
    storage: ctx.storage,
    runner: {} as never,
    scratchDir,
  } as unknown as CaptureJobOptions;
  const builds = new BuildModel(ctx.db, ctx.tables);
  return { ctx, options, builds };
}

describe("runCapturePhases", () => {
  it("skips a cancelled build without touching it (cancelled is terminal)", async () => {
    const { ctx, options, builds } = await setup();
    await builds.setStatus(ctx.build.id, "cancelled");
    const build = (await builds.get(ctx.build.id))!;
    const setStatus = vi.spyOn(BuildModel.prototype, "setStatus");

    const summary = await runCapturePhases(
      { buildId: build.id },
      options,
      builds,
      build,
      ctx.project,
    );

    expect(summary).toEqual({ storyCount: 0, failedCount: 0 });
    expect(setStatus).not.toHaveBeenCalled();
    expect((await builds.get(build.id))?.status).toBe("cancelled");
  });

  it("marks the build failed and rethrows when a phase throws", async () => {
    const { ctx, options, builds } = await setup();
    const recordLog = vi.fn();
    // Nothing was uploaded, so extracting the Storybook fails.
    await expect(
      runCapturePhases(
        { buildId: ctx.build.id, recordLog },
        options,
        builds,
        ctx.build,
        ctx.project,
      ),
    ).rejects.toThrow();
    expect((await builds.get(ctx.build.id))?.status).toBe("failed");
    expect(recordLog).toHaveBeenCalledWith(
      "error",
      "capture failed",
      expect.objectContaining({ durationMs: expect.any(Number) }),
    );
  });
});
