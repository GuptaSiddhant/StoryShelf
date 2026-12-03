import { afterEach, describe, expect, it, vi } from "vitest";
import { SnapshotModel } from "../models/snapshot.ts";
import type { Baseline } from "../schema/baseline.ts";
import {
  CONTEXT_VIEWPORT,
  makeCaptureContext,
  seedContextBaseline,
  storyEntry,
} from "../test-helpers/capture-context.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import type { InheritedStory } from "./affected.ts";
import { persistInherited } from "./persist-inherited.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

async function contextWithInherited(storyIds: string[]) {
  const ctx = await makeCaptureContext({ isDefault: false });
  await seedContextBaseline(ctx, { id: "bl1", storyId: "a" });
  const [baseline] = (await ctx.db.list(ctx.db.tables.baselines)) as unknown as Baseline[];
  const inherited: InheritedStory[] = storyIds.map((id) => ({
    story: storyEntry(id),
    viewport: CONTEXT_VIEWPORT,
    baseline: baseline!,
  }));
  return { ...ctx, inherited };
}

describe("persistInherited", () => {
  it("records an unchanged snapshot reusing the baseline screenshot", async () => {
    const ctx = await contextWithInherited(["a"]);
    const progress = vi.fn();
    expect([...(await persistInherited({ ...ctx, progress }))]).toEqual([]);
    const [snapshot] = await ctx.db.list(ctx.db.tables.snapshots);
    expect(snapshot).toMatchObject({
      storyId: "a",
      status: "unchanged",
      inherited: true,
      baselineId: "bl1",
      screenshotPath: "/baselines/bl1.png",
      diffPixels: 0,
      diffPassed: true,
    });
    expect(progress).toHaveBeenCalledTimes(1);
  });

  it("returns the story ids that failed, and keeps persisting the rest", async () => {
    const ctx = await contextWithInherited(["bad", "good"]);
    const create = SnapshotModel.prototype.create;
    vi.spyOn(SnapshotModel.prototype, "create").mockImplementation(async function (
      this: SnapshotModel,
      ...args: Parameters<SnapshotModel["create"]>
    ) {
      if (args[2].storyId === "bad") throw new Error("write failed");
      return await create.apply(this, args);
    });
    const logger = { error: vi.fn() } as never;
    const failed = await persistInherited({ ...ctx, logger });
    expect([...failed]).toEqual(["bad"]);
    expect(await ctx.db.list(ctx.db.tables.snapshots)).toHaveLength(1);
  });

  it("lets an abandoned run stop instead of counting it as a failure", async () => {
    const ctx = await contextWithInherited(["a"]);
    vi.spyOn(SnapshotModel.prototype, "create").mockRejectedValue(new JobAbortedError("deadline"));
    await expect(persistInherited(ctx)).rejects.toBeInstanceOf(JobAbortedError);
  });

  it("is empty with nothing inherited", async () => {
    expect((await persistInherited(await makeCaptureContext())).size).toBe(0);
  });
});
