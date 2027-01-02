import { describe, expect, it } from "vitest";
import { createUrlBuilder } from "../../urls.ts";
import {
  MAX_ANNOTATIONS,
  statusesForBuild,
  type BuildStateBuild,
  type BuildStateChange,
  type BuildStateExtras,
  type BuildStateFlags,
  type BuildStateSource,
  type PublishingState,
} from "./build-state.ts";
import { ALL_OUTPUTS, type StateOutputs } from "./outputs.ts";

const build = (overrides: Partial<BuildStateBuild> = {}): BuildStateBuild => ({
  id: "b1",
  gitSha: "abc123",
  status: "pending",
  snapshotCount: 10,
  changedCount: 4,
  approvedCount: 1,
  rejectedCount: 0,
  ...overrides,
});

function run(
  overrides: {
    build?: Partial<BuildStateBuild>;
    flags?: Partial<BuildStateFlags>;
    publishing?: PublishingState;
    approvals?: { given: number; required: number };
    changes?: BuildStateChange[];
    source?: BuildStateSource;
    prefix?: string;
    base?: string;
    supersededBy?: { id: string; sha: string };
    outputs?: StateOutputs;
    extras?: BuildStateExtras;
  } = {},
) {
  return statusesForBuild({
    build: build(overrides.build),
    projectSlug: "web",
    prefix: overrides.prefix ?? "storyshelf",
    urls: createUrlBuilder(overrides.base ?? "https://shelf.example.com/"),
    flags: { testing: true, review: false, ...overrides.flags },
    publishing: overrides.publishing ?? "success",
    approvals: overrides.approvals,
    changes: overrides.changes,
    supersededBy: overrides.supersededBy,
    extras: overrides.extras,
    source: overrides.source,
    outputs: overrides.outputs,
  });
}

const gate = (set: ReturnType<typeof run>) =>
  set.statuses.find((status) => status.name !== "storybook");

describe("statusesForBuild: the testing status", () => {
  it.each([
    ["pending", "pending", "Capturing and comparing screenshots"],
    ["capturing", "pending", "Capturing and comparing screenshots"],
    ["comparing", "pending", "Capturing and comparing screenshots"],
    ["reviewing", "pending", "Review open: 4 changes to review"],
    ["approved", "success", "Review closed: changes approved"],
    ["rejected", "failure", "Review closed: 2 changes rejected"],
    ["failed", "failure", "Capture failed"],
    ["cancelled", "cancelled", "Cancelled"],
  ])("%s -> %s", (status, state, description) => {
    const set = run({ build: { status, rejectedCount: 2 } });
    expect(gate(set)).toMatchObject({
      name: "testing",
      context: "storyshelf/testing",
      state,
      description,
      url: "https://shelf.example.com/projects/web/builds/b1/diff",
    });
  });

  it("says no visual changes when an approved build had none", () => {
    const set = run({
      build: { status: "approved", changedCount: 0, approvedCount: 0 },
      changes: [],
    });
    expect(gate(set)?.description).toBe("Review closed: no visual changes");
  });

  it("counts environment migrations instead of claiming no visual changes", () => {
    const envChange = JSON.stringify({ changed: ["browserVersion"], from: null, to: {} });
    const set = run({
      build: { status: "approved", snapshotCount: 3, changedCount: 0, isDefault: true },
      changes: [1, 2, 3].map((id) =>
        change(id, { status: "unchanged", ...(id < 3 ? { envChange } : {}) }),
      ),
    });
    expect(gate(set)?.description).toBe("Review closed: 2 environment migrations");
  });
});

const unchanged = (from: number, count: number) =>
  Array.from({ length: count }, (_, idx) => change(from + idx, { status: "unchanged" }));
const open = (from: number, count: number, status: string) =>
  Array.from({ length: count }, (_, idx) => change(from + idx, { status }));

describe("statusesForBuild: counting changes that need review (#1415)", () => {
  const wide = { snapshotCount: 400, approvedCount: 382, changedCount: 18, rejectedCount: 0 };

  it("counts the open snapshots, not changedCount minus the unchanged ones", () => {
    const set = run({
      build: { status: "reviewing", ...wide },
      changes: [...unchanged(1, 382), ...open(400, 13, "changed"), ...open(500, 5, "new")],
    });
    expect(gate(set)?.description).toBe("Review open: 18 changes to review");
    expect(set.comment?.markdown).toContain("18 visual changes need review");
  });

  it("counts approved snapshots only once every change is approved", () => {
    const set = run({
      build: { status: "approved", ...wide, changedCount: 0 },
      changes: [...unchanged(1, 382), ...open(400, 18, "approved")],
    });
    expect(gate(set)?.description).toBe("Review closed: 18 changes approved");
  });

  it("counts approved changes of a mixed approved and rejected build", () => {
    const set = run({
      build: { status: "rejected", ...wide, changedCount: 0, rejectedCount: 2 },
      changes: [...unchanged(1, 382), ...open(400, 16, "approved"), ...open(500, 2, "rejected")],
    });
    expect(gate(set)?.description).toBe("Review closed: 2 changes rejected");
    expect(set.comment).not.toBeNull();
  });

  it("keeps the on-changes comment after every change is approved", () => {
    const outputs = { ...ALL_OUTPUTS, comment: "on-changes" as const };
    const approved = {
      build: { status: "approved", ...wide, changedCount: 0 },
      changes: [...unchanged(1, 382), ...open(400, 18, "approved")],
      outputs,
    };
    expect(run(approved).comment).not.toBeNull();
    expect(run({ ...approved, changes: unchanged(1, 382) }).comment).toBeNull();
  });
});

describe("statusesForBuild: which statuses exist", () => {
  it("posts review instead of testing when testing is off and review is on", () => {
    const set = run({ flags: { testing: false, review: true }, build: { status: "approved" } });
    expect(set.statuses.map((status) => status.context)).toEqual([
      "storyshelf/review",
      "storyshelf/storybook",
    ]);
    expect(gate(set)).toMatchObject({ state: "success", description: "Build approved" });
  });

  it("maps the review verdict", () => {
    const flags = { testing: false, review: true };
    expect(gate(run({ flags, build: { status: "pending" } }))?.state).toBe("pending");
    expect(gate(run({ flags, build: { status: "rejected" } }))?.state).toBe("failure");
    expect(gate(run({ flags, build: { status: "failed" } }))?.state).toBe("failure");
    expect(gate(run({ flags, build: { status: "cancelled" } }))).toMatchObject({
      name: "review",
      state: "cancelled",
      description: "Cancelled",
    });
  });

  it("closes the pull request comment on a cancelled build, saying so", () => {
    for (const flags of [
      { testing: true, review: false },
      { testing: false, review: true },
    ]) {
      const set = run({ flags, build: { status: "cancelled" } });
      expect(set.comment?.state).toBe("cancelled");
      expect(set.comment?.markdown).toContain("Cancelled");
      expect(set.comment?.markdown).not.toContain("failed");
    }
  });

  it("shows approval progress while a build waits for several approvals", () => {
    const flags = { testing: false, review: true };
    const waiting = (given: number, required: number) =>
      gate(run({ flags, build: { status: "pending" }, approvals: { given, required } }));
    expect(waiting(1, 2)).toMatchObject({
      state: "pending",
      description: "Waiting for approvals: 1 of 2",
    });
    expect(waiting(0, 3)?.description).toBe("Waiting for approvals: 0 of 3");
    expect(waiting(0, 1)?.description).toBe("Waiting for a review verdict");
    expect(gate(run({ flags, build: { status: "pending" } }))?.description).toBe(
      "Waiting for a review verdict",
    );
  });

  it("closes the review status with a success once review is off and the build is accepted", () => {
    const flags = { testing: false, review: false };
    const set = run({ flags, build: { status: "approved" } });
    expect(set.statuses.map((status) => status.context)).toEqual([
      "storyshelf/review",
      "storyshelf/storybook",
    ]);
    expect(gate(set)).toMatchObject({
      state: "success",
      description: "Review is off",
      url: "https://shelf.example.com/projects/web/builds/b1/diff",
    });
    expect(set.comment?.state).toBe("success");
  });

  it("shows no review status with review off for a build that is not accepted", () => {
    const flags = { testing: false, review: false };
    for (const status of ["pending", "failed", "cancelled", "rejected"]) {
      expect(run({ flags, build: { status } }).statuses.map((entry) => entry.name)).toEqual([
        "storybook",
      ]);
    }
  });

  it("prefers testing when both are on", () => {
    const set = run({ flags: { testing: true, review: true } });
    expect(set.statuses.map((status) => status.name)).toEqual(["testing", "storybook"]);
  });

  it("posts only storybook with neither testing nor review", () => {
    const set = run({ flags: { testing: false, review: false } });
    expect(set.statuses.map((status) => status.name)).toEqual(["storybook"]);
    expect(set.comment?.state).toBe("success");
  });
});

describe("statusesForBuild: storybook", () => {
  it("links the published Storybook once published", () => {
    const status = run({ publishing: "success" }).statuses.at(-1);
    expect(status).toMatchObject({
      context: "storyshelf/storybook",
      state: "success",
      url: "https://shelf.example.com/projects/web/storybook/build/b1/index.html",
    });
  });

  it("is pending while publishing and failed when it failed, linking the build", () => {
    expect(run({ publishing: "pending" }).statuses.at(-1)).toMatchObject({
      state: "pending",
      url: "https://shelf.example.com/projects/web/builds/b1/diff",
    });
    expect(run({ publishing: "failure" }).statuses.at(-1)).toMatchObject({
      state: "failure",
      description: "Storybook could not be published",
    });
  });
});

describe("statusesForBuild: no status waits forever (every build status x publishing result x gate)", () => {
  const STATUSES = [
    "pending",
    "capturing",
    "comparing",
    "reviewing",
    "approved",
    "rejected",
    "failed",
    "cancelled",
  ];
  const PUBLISHING: PublishingState[] = ["pending", "success", "failure", "unavailable"];
  const FLAGS: Partial<BuildStateFlags>[] = [
    { testing: true, review: false },
    { testing: false, review: true },
    { testing: false, review: false },
  ];

  it.each(
    STATUSES.flatMap((status) =>
      PUBLISHING.flatMap((publishing) =>
        FLAGS.map((flags) => [status, publishing, flags] as const),
      ),
    ),
  )("%s, publishing %s, %o", (status, publishing, flags) => {
    const storybook = run({ build: { status }, publishing, flags }).statuses.at(-1);

    // The Storybook status only waits while publishing waits; every other result is final.
    expect(storybook?.state === "pending").toBe(publishing === "pending");
    if (publishing === "unavailable") {
      expect(storybook).toMatchObject({
        state: "failure",
        informational: true,
        description: "Storybook content unavailable, see build page",
        url: "https://shelf.example.com/projects/web/builds/b1/diff",
      });
    }
  });

  it("shows a capture that failed after a successful publish as the failure, not pending", () => {
    const set = run({ build: { status: "failed" }, publishing: "success" });
    expect(gate(set)).toMatchObject({ state: "failure", description: "Capture failed" });
    expect(set.statuses.at(-1)).toMatchObject({ state: "success" });
  });

  it("does not link the Storybook from the comment while its content is unavailable", () => {
    const set = run({ build: { status: "approved" }, publishing: "unavailable" });
    expect(set.comment?.markdown).not.toContain("/storybook/build/");
  });
});

const contexts = (prefix: string) => run({ prefix }).statuses.map((status) => status.context);

describe("statusesForBuild: names and links", () => {
  it("uses the channel prefix, so two projects in one repo stay apart", () => {
    expect(contexts("storyshelf-web")).toEqual([
      "storyshelf-web/testing",
      "storyshelf-web/storybook",
    ]);
    expect(contexts("storyshelf-docs")).toEqual([
      "storyshelf-docs/testing",
      "storyshelf-docs/storybook",
    ]);
  });
});

describe("statusesForBuild: nothing to show", () => {
  it("returns nothing without a commit", () => {
    expect(run({ build: { gitSha: "" } })).toEqual({ statuses: [], comment: null });
  });

  it("returns nothing for a synthetic local identity", () => {
    expect(run({ build: { gitSha: "local-a1b2c3d4e5f6" } })).toEqual({
      statuses: [],
      comment: null,
    });
  });
});

describe("statusesForBuild: the comment", () => {
  it("is keyed by the build page and carries state, summary and Storybook link", () => {
    const { comment } = run({ build: { status: "reviewing" } });
    expect(comment).toMatchObject({
      url: "https://shelf.example.com/projects/web/builds/b1/diff",
      state: "pending",
    });
    expect(comment?.markdown).toContain("### 🟡 StoryShelf: 4 visual changes need review");
    expect(comment?.markdown).toContain(
      "[**Review changes →**](https://shelf.example.com/projects/web/builds/b1/diff)",
    );
    expect(comment?.markdown).toContain("6 unchanged");
    expect(comment?.markdown).toContain(
      "[Storybook](https://shelf.example.com/projects/web/storybook/build/b1/index.html)",
    );
    expect(comment?.markdown).toContain("<sub>Commit `abc123`</sub>");
  });

  it("leaves out the Storybook link until published, and the summary without testing or review", () => {
    const { comment } = run({ publishing: "pending", flags: { testing: false, review: false } });
    expect(comment?.markdown).not.toContain("[Storybook]");
    expect(comment?.markdown).not.toContain("unchanged");
  });
});

const change = (n: number, overrides: Partial<BuildStateChange> = {}): BuildStateChange => ({
  id: `S${String(n)}`,
  status: "changed",
  storyTitle: "Button",
  storyName: `Story ${String(n)}`,
  storyImportPath: "./src/Button.stories.tsx",
  viewportName: "desktop",
  browser: "chromium",
  ...overrides,
});

describe("statusesForBuild: progress and annotations", () => {
  it("is queued before capture and running after", () => {
    expect(gate(run({ build: { status: "pending" } }))?.progress).toBe("queued");
    expect(gate(run({ build: { status: "capturing" } }))?.progress).toBe("running");
    expect(gate(run({ build: { status: "reviewing" } }))?.progress).toBe("running");
    expect(gate(run({ build: { status: "approved" } }))?.progress).toBeUndefined();
  });

  it("annotates every changed or new snapshot with its review link", () => {
    const set = run({
      build: { status: "reviewing" },
      changes: [
        change(1),
        change(2, { status: "new", storyImportPath: null, browser: undefined }),
        change(3, { status: "approved" }),
        change(4, { status: "unchanged" }),
      ],
    });
    expect(gate(set)?.annotations).toEqual([
      {
        path: "src/Button.stories.tsx",
        title: "Button / Story 1 (desktop, chromium)",
        message:
          "Visual change: review it at https://shelf.example.com/projects/web/builds/b1/diff?snapshot=S1",
        url: "https://shelf.example.com/projects/web/builds/b1/diff?snapshot=S1",
        level: "warning",
      },
      {
        path: ".storybook",
        title: "Button / Story 2 (desktop)",
        message:
          "New snapshot: review it at https://shelf.example.com/projects/web/builds/b1/diff?snapshot=S2",
        url: "https://shelf.example.com/projects/web/builds/b1/diff?snapshot=S2",
        level: "notice",
      },
    ]);
    expect(gate(set)?.omitted).toBeUndefined();
  });

  it.each(["a b&c=d#e", "100%", "ünï/日本", "x?y=1", "../up"])(
    "links a snapshot id %s as one query value, so the link opens that snapshot",
    (id) => {
      const status = gate(run({ build: { status: "reviewing" }, changes: [change(1, { id })] }));
      const url = status?.annotations?.[0]?.url ?? "";
      const parsed = new URL(url);
      expect(parsed.pathname).toBe("/projects/web/builds/b1/diff");
      expect(parsed.searchParams.get("snapshot")).toBe(id);
      expect(parsed.hash).toBe("");
      expect(status?.annotations?.[0]?.message).toContain(url);
    },
  );

  it("keeps a path prefix of the public origin in the build and snapshot links", () => {
    const set = run({
      base: "https://shelf.example.com/shelf/",
      build: { status: "reviewing" },
      changes: [change(1)],
    });
    expect(gate(set)?.url).toBe("https://shelf.example.com/shelf/projects/web/builds/b1/diff");
    expect(gate(set)?.annotations?.[0]?.url).toBe(
      "https://shelf.example.com/shelf/projects/web/builds/b1/diff?snapshot=S1",
    );
  });

  it("caps the annotations and counts the rest", () => {
    const changes = Array.from({ length: MAX_ANNOTATIONS + 7 }, (_, i) => change(i));
    const status = gate(run({ build: { status: "reviewing" }, changes }));
    expect(status?.annotations).toHaveLength(MAX_ANNOTATIONS);
    expect(status?.omitted).toBe(7);
  });

  it("annotates only the testing gate, never the storybook status or the review gate", () => {
    const withTesting = run({ changes: [change(1)] });
    expect(withTesting.statuses.find((s) => s.name === "storybook")?.annotations).toBeUndefined();
    const review = run({ flags: { testing: false, review: true }, changes: [change(1)] });
    expect(gate(review)?.annotations).toBeUndefined();
  });
});

/** A reviewing build that named `main`, with the host's answer and its standing. */
const claim = (branchVerified: string | null, isDefault = false) => ({
  status: "reviewing",
  gitBranch: "main",
  isDefault,
  branchVerified,
});

describe("statusesForBuild: a default-branch claim that did not count (#910)", () => {
  it.each([
    ["refused", "Commit is not on main: 4 changes to review"],
    ["unreachable", "Git host could not confirm main: 4 changes to review"],
    ["unverified", "Default branch not verified: 4 changes to review"],
  ])("says why a %s claim waits for review, and never passes", (verification, description) => {
    const status = gate(run({ build: claim(verification) }));
    expect(status).toMatchObject({ state: "pending", description });
  });

  it("reads like any review for a verified or unclaimed build", () => {
    expect(gate(run({ build: claim("verified", true) }))?.description).toBe(
      "Review open: 4 changes to review",
    );
    expect(gate(run({ build: claim(null) }))?.description).toBe("Review open: 4 changes to review");
  });

  it("says nothing more for an unverified claim the project counts", () => {
    expect(gate(run({ build: claim("unverified", true) }))?.description).toBe(
      "Review open: 4 changes to review",
    );
  });

  it("passes only after an approver accepted the changes", () => {
    const status = gate(
      run({
        build: { ...claim("refused"), status: "approved", changedCount: 0 },
        changes: [1, 2, 3, 4].map((n) => change(n, { status: "approved" })),
      }),
    );
    expect(status).toMatchObject({
      state: "success",
      description: "Review closed: 4 changes approved",
    });
  });
});

describe("statusesForBuild: a superseded build (ADR 0045)", () => {
  const supersededBy = { id: "b2", sha: "def4567890" };

  it("keeps the cancelled outcome and says which commit replaced it", () => {
    for (const flags of [{ testing: true }, { testing: false, review: true }]) {
      const set = run({ flags, build: { status: "cancelled" }, supersededBy });
      expect(gate(set)).toMatchObject({ state: "cancelled", description: "Superseded by def4567" });
      expect(set.comment?.state).toBe("cancelled");
      expect(set.comment?.markdown).toContain(
        "Cancelled: superseded by [`def4567`](https://shelf.example.com/projects/web/builds/b2/diff)",
      );
    }
  });

  it("changes nothing for a build that is not cancelled, or has no superseder", () => {
    expect(gate(run({ build: { status: "reviewing" }, supersededBy }))?.description).not.toContain(
      "Superseded",
    );
    expect(gate(run({ build: { status: "cancelled" } }))).toMatchObject({
      description: "Cancelled",
    });
  });
});

const skippedSource = (overrides: Partial<BuildStateSource> = {}): BuildStateSource => ({
  id: "src1",
  gitSha: "1234567890abcdef",
  status: "approved",
  available: true,
  ...overrides,
});
const skippedRun = (overrides: Parameters<typeof run>[0] = {}) =>
  run({
    ...overrides,
    build: { id: "sk1", gitSha: "fedcba0987", status: "skipped", ...overrides.build },
  });

describe("statusesForBuild: a skipped build (ADR 0044, decision 5)", () => {
  it("is green with the source's short sha while the source is approved", () => {
    const set = skippedRun({ source: skippedSource() });
    expect(gate(set)).toMatchObject({
      name: "testing",
      state: "success",
      description: "No story changed since 1234567",
      url: "https://shelf.example.com/projects/web/builds/sk1/diff",
    });
  });

  it("uses the review gate when only review is on", () => {
    const set = skippedRun({ source: skippedSource(), flags: { testing: false, review: true } });
    expect(gate(set)).toMatchObject({
      name: "review",
      state: "success",
      description: "No story changed since 1234567",
    });
  });

  it.each([
    ["rejected", "failure"],
    ["failed", "failure"],
    ["cancelled", "cancelled"],
    ["reviewing", "pending"],
    ["capturing", "pending"],
  ])("follows a source that is now %s -> %s", (status, state) => {
    expect(gate(skippedRun({ source: skippedSource({ status }) }))).toMatchObject({ state });
  });

  it("fails when the source build no longer exists", () => {
    const set = skippedRun({});
    expect(gate(set)).toMatchObject({ state: "failure" });
    expect(set.statuses.map((status) => status.name)).toEqual(["testing"]);
  });

  it("links the source's Storybook only while the source is available", () => {
    const linked = skippedRun({ source: skippedSource() });
    expect(linked.statuses.find((status) => status.name === "storybook")).toMatchObject({
      state: "success",
      informational: true,
      url: "https://shelf.example.com/projects/web/storybook/build/src1/index.html",
    });
    const gone = skippedRun({ source: skippedSource({ available: false }) });
    expect(gone.statuses.map((status) => status.name)).toEqual(["testing"]);
  });

  it("shows no gate with neither testing nor review, only the available Storybook", () => {
    const set = skippedRun({ source: skippedSource(), flags: { testing: false, review: false } });
    expect(set.statuses.map((status) => status.name)).toEqual(["storybook"]);
  });

  it("writes one comment line that links both builds and carries the gate state", () => {
    const set = skippedRun({ source: skippedSource() });
    expect(set.comment).toMatchObject({
      url: "https://shelf.example.com/projects/web/builds/sk1/diff",
      state: "success",
    });
    const markdown = set.comment?.markdown ?? "";
    expect(markdown.split("\n")).toHaveLength(1);
    expect(markdown).toContain("(https://shelf.example.com/projects/web/builds/sk1/diff)");
    expect(markdown).toContain(
      "[`1234567`](https://shelf.example.com/projects/web/builds/src1/diff)",
    );
    expect(markdown).toContain("⏭️ StoryShelf: Skipped: no story changed since");
  });

  it("says so in the comment when the source is gone", () => {
    expect(skippedRun({}).comment?.markdown).toContain("no longer exists");
  });

  it("waits (pending) on a source status it does not know, and shows nothing for a local identity", () => {
    expect(gate(skippedRun({ source: skippedSource({ status: "skipped" }) }))).toMatchObject({
      state: "pending",
    });
    expect(
      skippedRun({ build: { gitSha: "local-abc123def456" }, source: skippedSource() }),
    ).toEqual({ statuses: [], comment: null });
  });

  it("shows nothing without a commit, like any build", () => {
    expect(skippedRun({ build: { gitSha: "" }, source: skippedSource() })).toEqual({
      statuses: [],
      comment: null,
    });
  });
});

const names = (set: ReturnType<typeof run>) => set.statuses.map((status) => status.name);
const commentOutputs = (comment: StateOutputs["comment"]): StateOutputs => ({
  ...ALL_OUTPUTS,
  comment,
});

describe("statusesForBuild: a repository link's outputs (ADR 0054, decision 10)", () => {
  const reviewing: { build: Partial<BuildStateBuild>; changes: BuildStateChange[] } = {
    build: { status: "reviewing" },
    changes: [change(1)],
  };

  it("posts everything with every output on, as a per-project channel does", () => {
    expect(run({ ...reviewing, outputs: ALL_OUTPUTS })).toEqual(run(reviewing));
  });

  it("always keeps the gate; the Storybook status and annotations can be off", () => {
    const set = run({
      ...reviewing,
      outputs: { storybook: false, comment: "always", annotations: false },
    });
    expect(names(set)).toEqual(["testing"]);
    expect(gate(set)?.annotations).toBeUndefined();
    expect(set.comment).not.toBeNull();
  });

  it("keeps the comment always, only for a build with changes, or never", () => {
    expect(run({ ...reviewing, outputs: commentOutputs("off") }).comment).toBeNull();
    expect(run({ ...reviewing, outputs: commentOutputs("on-changes") }).comment).not.toBeNull();
    expect(
      run({ build: { status: "approved", changedCount: 0 }, outputs: commentOutputs("on-changes") })
        .comment,
    ).toBeNull();
  });

  it("keeps the review gate of a hosting-only project", () => {
    const set = run({
      flags: { testing: false, review: true },
      outputs: { storybook: false, comment: "off", annotations: false },
    });
    expect(names(set)).toEqual(["review"]);
  });
});

const withChanges = (overrides: Partial<Parameters<typeof run>[0]> = {}) =>
  run({
    build: { status: "reviewing" },
    publishing: "success",
    changes: [
      change(1, { storyId: "button--s1", diffRatio: 0.024 }),
      change(2, { status: "new", storyId: "button--s2" }),
      change(3, { status: "unchanged" }),
    ],
    ...overrides,
  });

describe("statusesForBuild: the comment's changed stories", () => {
  it("lists changed and new stories with the review page and the story in the Storybook", () => {
    const markdown = withChanges().comment?.markdown ?? "";
    expect(markdown).toContain(
      "| Button / Story 1 | chromium, desktop | 2.4 % | [review](https://shelf.example.com/projects/web/builds/b1/diff?snapshot=S1) · [story](https://shelf.example.com/projects/web/storybook/build/b1/index.html?path=/story/button--s1) |",
    );
    expect(markdown).toContain("| Button / Story 2 | chromium, desktop | new |");
    expect(markdown).not.toContain("Story 3");
    expect(markdown).not.toContain("iframe.html");
  });

  it("links no story until the Storybook is published, and lists none without testing", () => {
    expect(withChanges({ publishing: "pending" }).comment?.markdown).not.toContain("[story]");
    const hosting = withChanges({ flags: { testing: false, review: true } }).comment?.markdown;
    expect(hosting).not.toContain("| Story |");
  });

  it("gives the gate, not the Storybook status, the comment as its check-run summary", () => {
    const set = withChanges();
    for (const status of set.statuses) {
      expect(status.summary).toBe(status.name === "storybook" ? undefined : set.comment?.markdown);
    }
  });

  it("reports a partial capture with the commit's update time and the extras", () => {
    const markdown =
      withChanges({
        build: { status: "reviewing", inheritedCount: 8, updatedAt: "2026-11-20T16:42:00Z" },
        extras: { failedTests: ["Form / Submit"], a11yCount: 2 },
      }).comment?.markdown ?? "";
    expect(markdown).toContain("partial capture (2 of 10 stories)");
    expect(markdown).toContain("updated 16:42 UTC");
    expect(markdown).toContain("1 failing Storybook test");
    expect(markdown).toContain("2 a11y findings");
  });
});
