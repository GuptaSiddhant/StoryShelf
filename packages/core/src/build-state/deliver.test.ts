import { describe, expect, it } from "vitest";
import { BuildReviewModel } from "../models/build-review.ts";
import { CaptureJobModel } from "../models/capture-job.ts";
import { ProjectModel } from "../models/project.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import { publicOriginOf } from "../test-helpers/public-origin.ts";
import { storybookDir } from "../utils/paths.ts";
import { deliverBuildState, stateTargets } from "./deliver.ts";
import { statusLog, world } from "./test-world.ts";

const storybook = (w: Awaited<ReturnType<typeof world>>) => statusLog(w.git).at(-1);
const deliver = async (w: Awaited<ReturnType<typeof world>>) =>
  await deliverBuildState(
    { ...w.deps, flags: () => ({ testing: true, review: false }) },
    {
      buildId: w.build.id,
      channelId: w.channelId,
    },
  );
const publishJob = async (w: Awaited<ReturnType<typeof world>>) =>
  await new CaptureJobModel(w.db).create(
    { id: "pub1", kind: "publish", buildId: w.build.id, maxAttempts: 3 },
    "2026-01-01T00:00:00.000Z",
  );

describe("deliverBuildState: a skipped build (ADR 0044)", () => {
  it("shows the source's current outcome, and follows it when the source is rejected", async () => {
    const w = await world();
    await w.builds.setStatus(w.build.id, "approved");
    const skipped = await w.builds.createSkipped({
      projectId: w.project.id,
      gitSha: "fedcba987654",
      gitBranch: "feature/x",
      sourceBuildId: w.build.id,
      changedFiles: [],
    });
    const run = async () =>
      await deliverBuildState(
        { ...w.deps, flags: () => ({ testing: true, review: false }) },
        { buildId: skipped.id, channelId: w.channelId },
      );
    await expect(run()).resolves.toBe("delivered");
    const testing = () =>
      w.git.calls.filter(
        (call) => call.target.kind === "status" && call.target.context === "storyshelf/testing",
      );
    expect(testing().at(-1)).toMatchObject({
      state: "success",
      target: { description: "No story changed since abc123" },
    });
    await w.builds.setStatus(w.build.id, "rejected");
    await run();
    expect(testing().at(-1)).toMatchObject({ state: "failure" });
  });
});

const skippedFromApproved = async () => {
  const w = await world();
  await w.builds.setStatus(w.build.id, "approved");
  const skipped = await w.builds.createSkipped({
    projectId: w.project.id,
    gitSha: "fedcba987654",
    gitBranch: "feature/x",
    sourceBuildId: w.build.id,
    changedFiles: [],
  });
  const run = async () =>
    await deliverBuildState(
      { ...w.deps, flags: () => ({ testing: true, review: false }) },
      { buildId: skipped.id, channelId: w.channelId },
    );
  return { w, run };
};

/** The skipped build's source has one snapshot with a known environment mismatch. */
async function mismatched() {
  const made = await skippedFromApproved();
  const { w } = made;
  await new SnapshotModel(w.db).create(w.project.id, w.build.id, {
    storyId: "a",
    storyName: "A",
    storyTitle: "T",
    storyImportPath: "",
    viewportName: "desktop",
    viewportWidth: 1,
    viewportHeight: 1,
    screenshotPath: "a.png",
    status: "unchanged",
    envChange: JSON.stringify({ changed: ["browserVersion"], from: null, to: {} }),
  });
  await w.builds.updateCounts(w.build.id);
  return made;
}
const last = (w: Awaited<ReturnType<typeof world>>) =>
  statusLog(w.git).findLast(([context]) => context === "storyshelf/testing")?.[1];

describe("deliverBuildState: the environment mismatch policy (ADR 0038)", () => {
  it("reads the project's setting at delivery, for the build and the one skipped from it", async () => {
    const { w, run } = await mismatched();
    const projects = new ProjectModel(w.db);
    for (const [strictEnvironment, state] of [
      [false, "success"],
      [true, "failure"],
      [false, "success"],
    ] as const) {
      // oxlint-disable no-await-in-loop -- each step reads what the one before wrote
      await projects.update(w.project.id, { strictEnvironment });
      await deliver(w);
      expect(last(w)).toBe(state);
      await run();
      expect(last(w)).toBe(state);
      // oxlint-enable no-await-in-loop
    }
  });
});

describe("deliverBuildState: a skipped build's Storybook status (ADR 0044)", () => {
  it("links the source's Storybook while the source is published", async () => {
    const { w, run } = await skippedFromApproved();
    await w.storage.write(
      `${storybookDir(w.project.id, w.build.id)}/manifest.json`,
      Buffer.from("{}"),
    );
    await run();
    expect(statusLog(w.git)).toContainEqual(["storyshelf/storybook", "success"]);
  });

  it("leaves the Storybook status out while the source is not available", async () => {
    const { w, run } = await skippedFromApproved();
    await run();
    expect(statusLog(w.git)).toEqual([["storyshelf/testing", "success"]]);
  });
});

describe("deliverBuildState", () => {
  it("shows a build that was never captured: pending statuses and the comment", async () => {
    const w = await world();
    const result = await deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId });
    expect(result).toBe("delivered");
    expect(statusLog(w.git)).toEqual([
      ["storyshelf/testing", "pending"],
      ["storyshelf/storybook", "pending"],
    ]);
    expect(w.git.calls.at(-1)?.target.kind).toBe("comment");
    expect(w.git.calls[0]?.url).toBe(
      `https://shelf.example.com/projects/${w.project.slug}/builds/${w.build.id}/diff`,
    );
    expect(w.git.secrets).toEqual(["ghp_token"]);
  });

  it("links with the resolved public origin", async () => {
    const w = await world();
    const deps = {
      ...w.deps,
      publicOrigin: publicOriginOf("https://detected.example.com"),
    };
    await deliverBuildState(deps, { buildId: w.build.id, channelId: w.channelId });
    expect(w.git.calls[0]?.url).toBe(
      `https://detected.example.com/projects/${w.project.slug}/builds/${w.build.id}/diff`,
    );
  });

  it("writes nothing while no public origin is resolved", async () => {
    const w = await world();
    const results = await Promise.all(
      [undefined, ""].map(async (origin) => {
        const deps = { ...w.deps, publicOrigin: publicOriginOf(origin) };
        return await deliverBuildState(deps, { buildId: w.build.id, channelId: w.channelId });
      }),
    );
    expect(results).toEqual(["no-origin", "no-origin"]);
    expect(w.git.calls).toEqual([]);
  });

  it("reads the build as it is now", async () => {
    const w = await world();
    await w.builds.setStatus(w.build.id, "approved");
    await deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId });
    expect(statusLog(w.git)[0]).toEqual(["storyshelf/testing", "success"]);
  });

  it("marks the Storybook published once its manifest exists", async () => {
    const w = await world();
    await w.storage.write(
      `${storybookDir(w.project.id, w.build.id)}/manifest.json`,
      Buffer.from("{}"),
    );
    await deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId });
    expect(statusLog(w.git)).toContainEqual(["storyshelf/storybook", "success"]);
  });

  it("names statuses after the channel prefix", async () => {
    const w = await world({ config: { prefix: "storyshelf-web" } });
    await deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId });
    expect(statusLog(w.git).map(([context]) => context)).toEqual([
      "storyshelf-web/testing",
      "storyshelf-web/storybook",
    ]);
  });

  it("posts only the Storybook status without testing", async () => {
    const w = await world();
    await deliverBuildState(
      { ...w.deps, flags: () => ({ testing: false, review: false }) },
      { buildId: w.build.id, channelId: w.channelId },
    );
    expect(statusLog(w.git)).toEqual([["storyshelf/storybook", "pending"]]);
  });

  it("shows approval progress on the review status", async () => {
    const w = await world();
    await w.db.update(w.db.tables.projects, w.project.id, { reviewApprovals: 2 });
    await new BuildReviewModel(w.db).add(w.build.id, "u1", "approved");
    await new BuildReviewModel(w.db).add(w.build.id, "u2", "approved");
    await new BuildReviewModel(w.db).add(w.build.id, "u2", "rejected");
    await deliverBuildState(
      { ...w.deps, flags: () => ({ testing: false, review: true }) },
      { buildId: w.build.id, channelId: w.channelId },
    );
    expect(w.git.calls[0]).toMatchObject({
      state: "pending",
      target: { description: "Waiting for approvals: 1 of 2" },
    });
  });

  it("closes the review status after the switch-off pass accepted the build", async () => {
    const w = await world();
    await w.builds.setStatus(w.build.id, "approved");
    await deliverBuildState(
      { ...w.deps, flags: () => ({ testing: false, review: false }) },
      { buildId: w.build.id, channelId: w.channelId },
    );
    // Accepted without a published Storybook (testing off): not a wait, so not `pending` forever.
    expect(statusLog(w.git)).toEqual([
      ["storyshelf/review", "success"],
      ["storyshelf/storybook", "failure"],
    ]);
    expect(w.git.calls[0]?.target).toMatchObject({ description: "Review is off" });
    expect(w.git.calls[1]?.target).toMatchObject({
      description: "Storybook content unavailable, see build page",
    });
  });

  describe("a reviewed build whose Storybook manifest is not there", () => {
    it("waits while a publish job is open (a capture can finish before publishing does)", async () => {
      const w = await world();
      await w.builds.setStatus(w.build.id, "approved");
      await publishJob(w);
      await deliver(w);
      expect(storybook(w)).toEqual(["storyshelf/storybook", "pending"]);
    });

    it.each(["done", "failed", "cancelled"] as const)(
      "is unavailable once the publish job has ended %s with no manifest",
      async (outcome) => {
        const w = await world();
        await w.builds.setStatus(w.build.id, "approved");
        await publishJob(w);
        await new CaptureJobModel(w.db).finishJob("pub1", outcome, "2026-01-01T00:01:00.000Z");
        await deliver(w);
        expect(storybook(w)).toEqual(["storyshelf/storybook", "failure"]);
      },
    );

    it("is unavailable when no publish job ever existed (inline publish, then lost content)", async () => {
      const w = await world();
      await w.builds.setStatus(w.build.id, "capturing");
      await w.builds.setStatus(w.build.id, "reviewing");
      await deliver(w);
      expect(storybook(w)).toEqual(["storyshelf/storybook", "failure"]);
    });
  });

  it("writes nothing for a local identity", async () => {
    const w = await world();
    await w.db.update(w.db.tables.builds, w.build.id, { gitSha: "local-a1b2c3d4e5f6" });
    expect(await deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId })).toBe(
      "delivered",
    );
    expect(w.git.calls).toHaveLength(0);
  });

  it("throws when the host refuses, and says why nothing was written otherwise", async () => {
    const w = await world();
    w.failure.message = "HTTP 401: Bad credentials";
    await expect(
      deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId }),
    ).rejects.toThrow("HTTP 401");
    expect(await deliverBuildState(w.deps, { buildId: "gone", channelId: w.channelId })).toBe(
      "no-build",
    );
    expect(await deliverBuildState(w.deps, { buildId: w.build.id, channelId: "gone" })).toBe(
      "no-channel",
    );
    await w.db.update(w.db.tables.notificationChannels, w.channelId, { enabled: false });
    expect(await deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId })).toBe(
      "disabled",
    );
    await w.db.update(w.db.tables.notificationChannels, w.channelId, {
      enabled: true,
      provider: "unwired",
    });
    expect(await deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId })).toBe(
      "no-provider",
    );
  });

  it("refuses a channel of another project", async () => {
    const w = await world();
    const other = await world({ db: w.db });
    expect(
      await deliverBuildState(w.deps, { buildId: w.build.id, channelId: other.channelId }),
    ).toBe("no-channel");
  });
});

describe("stateTargets", () => {
  it("lists enabled channels of wired state providers, skipping unreadable secrets", async () => {
    const w = await world();
    await w.channels.create({ projectId: w.project.id, provider: "slack-webhook", config: {} });
    await w.channels.create({
      projectId: w.project.id,
      provider: "fake-git",
      config: {},
      secret: "t",
      enabled: false,
    });
    expect((await stateTargets(w.deps, w.project.id)).map((t) => t.channel.id)).toEqual([
      w.channelId,
    ]);
    const unreadable = await stateTargets(
      { ...w.deps, secret: "another-secret-0123456789ab" },
      w.project.id,
    );
    expect(unreadable).toEqual([]);
  });
});

describe("deliverBuildState: annotations", () => {
  it("annotates the changed snapshots of the testing status with their review links", async () => {
    const w = await world();
    const snapshots = new SnapshotModel(w.db);
    const changed = await snapshots.create(w.project.id, w.build.id, {
      storyId: "button--primary",
      storyName: "Primary",
      storyTitle: "Button",
      storyImportPath: "./src/Button.stories.tsx",
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 800,
      screenshotPath: "s.png",
    });
    await snapshots.setStatus(changed.id, "changed");
    await w.builds.updateCounts(w.build.id);
    await w.builds.setStatus(w.build.id, "capturing");
    await w.builds.setStatus(w.build.id, "reviewing");
    await deliverBuildState(w.deps, { buildId: w.build.id, channelId: w.channelId });
    const target = w.git.calls[0]?.target;
    expect(target).toMatchObject({ kind: "status", progress: "running" });
    expect(target?.kind === "status" ? target.annotations : []).toMatchObject([
      {
        path: "src/Button.stories.tsx",
        url: `https://shelf.example.com/projects/${w.project.slug}/builds/${w.build.id}/diff?snapshot=${changed.id}`,
      },
    ]);
  });
});
