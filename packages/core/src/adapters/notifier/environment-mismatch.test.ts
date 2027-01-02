import { describe, expect, it } from "vitest";
import { createUrlBuilder } from "../../urls.ts";
import { statusesForBuild, type BuildStateChange, type BuildStateInput } from "./build-state.ts";
import { MAX_DESCRIPTION } from "./environment-mismatch.ts";

const KNOWN = JSON.stringify({ changed: ["browserVersion"], from: null, to: {} });
const REMEASURED = JSON.stringify({ changed: [], unknown: ["fontsHash"], from: null, to: {} });
const UNRECORDED = JSON.stringify({ changed: ["unknown"], from: null, to: {} });

const snapshot = (id: number, over: Partial<BuildStateChange> = {}): BuildStateChange => ({
  id: `s${String(id)}`,
  status: "unchanged",
  storyTitle: "Button",
  storyName: `Story ${String(id)}`,
  storyImportPath: null,
  viewportName: "desktop",
  envChange: KNOWN,
  ...over,
});

interface Case extends Partial<Omit<BuildStateInput, "build">> {
  build?: Partial<BuildStateInput["build"]>;
  strict?: boolean;
}

function run({ build, strict, ...rest }: Case) {
  return statusesForBuild({
    build: {
      id: "b1",
      gitSha: "abc1234def",
      status: "approved",
      snapshotCount: 2,
      changedCount: 0,
      approvedCount: 2,
      rejectedCount: 0,
      isDefault: false,
      ...build,
    },
    projectSlug: "web",
    prefix: "storyshelf",
    urls: createUrlBuilder("https://shelf.example.com/"),
    flags: { testing: true, review: false },
    publishing: "success",
    strictEnvironment: strict,
    changes: [snapshot(1), snapshot(2, { envChange: null })],
    ...rest,
  });
}
const gate = (input: Case) => run(input).statuses.find((status) => status.name !== "storybook");

describe("a mismatch with the default policy", () => {
  it("is named and leaves every state as it was", () => {
    expect(gate({})).toMatchObject({
      state: "success",
      description: "Review closed: no visual changes; environment mismatch in 1 snapshot",
    });
    expect(gate({ changes: [snapshot(1, { status: "approved" }), snapshot(2)] })).toMatchObject({
      state: "success",
      description: "Review closed: 1 change approved; environment mismatch in 2 snapshots",
    });
    expect(gate({ build: { status: "reviewing", changedCount: 1 } })).toMatchObject({
      state: "pending",
      description: "Review open: 1 change to review; environment mismatch in 1 snapshot",
    });
  });

  it("warns in the comment without changing its headline", () => {
    const markdown = run({}).comment?.markdown ?? "";
    expect(markdown).toContain("✅ StoryShelf: Approved");
    expect(markdown).toContain("**Environment mismatch:** 1 snapshot was compared");
    expect(markdown).not.toContain("blocks the check");
  });
});

describe("a mismatch with the strict policy", () => {
  it.each([
    ["clean pixels", [snapshot(1)]],
    ["approved pixel changes", [snapshot(1, { status: "approved" })]],
  ])("fails an accepted build with %s, in words that are not a pixel change", (_name, changes) => {
    expect(gate({ strict: true, changes })).toMatchObject({
      name: "testing",
      state: "failure",
      description: "Blocked: environment mismatch in 1 snapshot, not a pixel change",
    });
  });

  it("keeps an open review pending and says the mismatch blocks too", () => {
    expect(gate({ strict: true, build: { status: "reviewing", changedCount: 1 } })).toMatchObject({
      state: "pending",
      description:
        "Review open: 1 change to review; environment mismatch in 1 snapshot also blocks",
    });
  });

  it("explains the block in the comment and the check summary, never as approved", () => {
    const set = run({ strict: true });
    const markdown = set.comment?.markdown ?? "";
    expect(set.comment?.state).toBe("failure");
    expect(markdown).toContain("⛔ StoryShelf: Blocked by environment mismatch");
    expect(markdown).toContain("approving the visual changes does not lift it");
    expect(markdown).not.toContain("Approved");
    expect(set.statuses[0]?.summary).toBe(markdown);
  });

  it("does not touch the review gate of a deployment without testing", () => {
    const flags = { testing: false, review: true };
    expect(gate({ strict: true, flags })).toMatchObject({ name: "review", state: "success" });
  });
});

describe("what is not a mismatch, in either mode", () => {
  it.each([
    ["a re-measured component", REMEASURED],
    ["an environment never recorded", UNRECORDED],
    ["no recorded change", null],
  ])("%s", (_name, envChange) => {
    const changes = [snapshot(1, { envChange })];
    for (const strict of [false, true]) {
      expect(gate({ strict, changes })).toMatchObject({
        state: "success",
        description: "Review closed: no visual changes",
      });
    }
  });

  it("a default-branch migration, which is never blocked", () => {
    expect(gate({ strict: true, build: { isDefault: true } })).toMatchObject({
      state: "success",
      description: "Review closed: 1 environment migration",
    });
  });

  it("a local comparison, which has no check at all", () => {
    expect(run({ strict: true, build: { gitSha: "local-abc" } })).toEqual({
      statuses: [],
      comment: null,
    });
  });
});

describe("outcomes the policy never changes", () => {
  it.each(["rejected", "failed", "cancelled", "pending", "capturing", "comparing"])(
    "%s reads the same in both modes as without a mismatch",
    (status) => {
      const without = gate({ build: { status }, changes: [snapshot(1, { envChange: null })] });
      for (const strict of [false, true]) {
        const withMismatch = gate({ strict, build: { status }, changes: [snapshot(1)] });
        expect(withMismatch).toMatchObject({
          state: without?.state,
          description: without?.description,
        });
      }
    },
  );
});

describe("a skipped build repeats an accepted build with a mismatch", () => {
  const source = {
    id: "src1",
    gitSha: "1234567890",
    status: "approved",
    available: true,
    environmentMismatches: 2,
  };
  const skipped = { status: "skipped", snapshotCount: 0 };

  it("is blocked with it under the strict policy, and says why", () => {
    const set = run({ strict: true, build: skipped, source, changes: undefined });
    expect(set.statuses[0]).toMatchObject({
      name: "testing",
      state: "failure",
      description: "No story changed since 1234567, which an environment mismatch blocks",
    });
    expect(set.comment?.markdown).toContain("blocked by its environment mismatch");
  });

  it.each([
    ["the default policy", false, 2],
    ["a source without a mismatch", true, 0],
  ])("stays green with %s", (_name, strict, environmentMismatches) => {
    const set = run({ strict, build: skipped, source: { ...source, environmentMismatches } });
    expect(set.statuses[0]).toMatchObject({ state: "success" });
  });
});

describe("the length of a description", () => {
  const MANY = 12_345;
  const many = Array.from({ length: MANY }, (_, idx) => snapshot(idx, { status: "approved" }));

  it("leaves the suffix out when the host would refuse the text, and the comment keeps it", () => {
    const gitBranch = `release/${"long-name-".repeat(6)}`;
    const claim = {
      status: "reviewing",
      changedCount: MANY,
      gitBranch,
      branchVerified: "unreachable",
    };
    for (const strict of [false, true]) {
      const set = run({ strict, build: claim, changes: many });
      expect(set.statuses[0]?.description).toBe(
        `Git host could not confirm ${gitBranch}: 12345 changes to review`,
      );
      expect(set.comment?.markdown).toContain("**Environment mismatch:** 12345 snapshots");
      expect(set.statuses[0]?.summary).toContain("**Environment mismatch:**");
    }
  });

  it("fits for every other text, with large counts", () => {
    const source = {
      id: "src1",
      gitSha: "f".repeat(40),
      status: "approved",
      available: true,
      environmentMismatches: MANY,
    };
    const cases: Case[] = [
      { strict: false, changes: many },
      { strict: true, changes: many },
      { strict: true, changes: many, build: { status: "reviewing", changedCount: MANY } },
      { strict: true, build: { status: "skipped" }, source },
    ];
    for (const input of cases) {
      const description = gate(input)?.description ?? "";
      expect(description).toContain("environment mismatch");
      expect(description.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
    }
  });
});
