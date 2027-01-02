/**
 * What the shared operations ask of a dialect: the order of the locks, and which work may be repeated.
 * That the locks then hold across sessions is proven per dialect, by the contract suites.
 */
import { ReferenceGenerationConflict } from "@storyshelf/core/adapter/database";
import { describe, expect, it, vi } from "vitest";
import { prepareBaselines } from "./baseline-preparation.ts";
import { lifecycleOver } from "./build-reference-lifecycle.ts";
import type { Row } from "./dialect.ts";
import { recordingDialect } from "./test-fixtures/recording-dialect.ts";

const change = (projectId: string, id: string, buildIds: string[], expectedGeneration = 0) => ({
  owner: { projectId, type: "baseline" as const, id },
  buildIds,
  expectedGeneration,
});

/** Every build named in an `IN` list is available. */
function available(statement: string): Row[] {
  const ids = / IN \((?<ids>[^)]*)\)/u.exec(statement)?.groups?.["ids"]?.split(", ") ?? [];
  return ids.map((id) => ({ id, retention_state: "available" }));
}

describe("replaceManyFencedReferences", () => {
  it("fences owners by key, then share-locks builds by project and id, whatever the caller's order", async () => {
    const { dialect, steps } = recordingDialect(available);
    await lifecycleOver(dialect).replaceManyFencedReferences(
      [
        change("q", "b", ["4", "3"]),
        change("p", "z", ["2"]),
        change("q", "a", ["3"]),
        change("p", "c", ["1", "2"]),
      ],
      async () => {
        steps.push("domain write");
        await Promise.resolve();
      },
    );

    const builds = "SELECT id, retention_state FROM builds WHERE project_id =";
    expect(steps.slice(0, 7)).toEqual([
      "fence p/c",
      "fence p/z",
      "fence q/a",
      "fence q/b",
      `${builds} p AND id IN (1, 2) ORDER BY id FOR SHARE`,
      `${builds} q AND id IN (3, 4) ORDER BY id FOR SHARE`,
      "domain write",
    ]);
  });

  it("writes nothing once a fence is stale", async () => {
    const { dialect, steps } = recordingDialect(available, { b: 3 });
    const write = vi.fn(async () => await Promise.resolve());
    const replacing = lifecycleOver(dialect).replaceManyFencedReferences(
      [change("p", "a", ["1"]), change("p", "b", ["2"], 2)],
      write,
    );

    await expect(replacing).rejects.toBeInstanceOf(ReferenceGenerationConflict);
    expect(write).not.toHaveBeenCalled();
    expect(steps).toEqual(["fence p/a", "fence p/b"]);
  });

  it("writes nothing when a referenced build is unavailable", async () => {
    const { dialect, steps } = recordingDialect(() => [{ id: "1", retention_state: "deleting" }]);
    const write = vi.fn(async () => await Promise.resolve());
    await expect(
      lifecycleOver(dialect).replaceManyFencedReferences([change("p", "a", ["1"])], write),
    ).rejects.toThrow("Referenced build is unavailable");
    expect(write).not.toHaveBeenCalled();
    expect(steps).toHaveLength(2);
  });
});

describe("claimDeletion", () => {
  it("locks the build exclusively before it looks for a reference", async () => {
    const { dialect, steps } = recordingDialect((statement) =>
      statement.includes("FROM builds") ? [{ retention_state: "available" }] : [{ found: 1 }],
    );
    expect(await lifecycleOver(dialect).claimDeletion("p", "1")).toBe("protected");
    expect(steps).toEqual([
      "SELECT retention_state FROM builds WHERE project_id = p AND id = 1 FOR UPDATE",
      "SELECT 1 FROM build_references WHERE build_id = 1 LIMIT 1",
    ]);
  });
});

describe("which work may be repeated after a deadlock", () => {
  it("never repeats a caller's callback or the boot's preparation", async () => {
    const { dialect, work } = recordingDialect();
    const lifecycle = lifecycleOver(dialect);
    await lifecycle.replaceManyFencedReferences([], async () => await Promise.resolve());
    await lifecycle.completeDeletion("p", "1", async () => await Promise.resolve());
    await prepareBaselines(dialect);
    expect(work).toEqual(["once", "once", "once"]);
  });

  it("lets the lifecycle's own statements run again", async () => {
    const { dialect, work } = recordingDialect();
    const lifecycle = lifecycleOver(dialect);
    await lifecycle.referenceGeneration({ projectId: "p", type: "baseline", id: "a" });
    await lifecycle.claimDeletion("p", "1");
    await lifecycle.listDeleting("p");
    await lifecycle.releaseBuildContent("p", "1", []);
    await lifecycle.markStorageDeleted("p", "1");
    await lifecycle.contentUsage("p");
    await lifecycle.holdsContentClaim("h", "t");
    await lifecycle.abandonContentClaim("h", "t");
    await lifecycle.finishContentCollection("h", "t");
    expect(new Set(work)).toEqual(new Set(["repeatable"]));
    expect(work).toHaveLength(9);
  });
});
