/** A deletion's steps are read after the build's lock; their rows are asserted per dialect. */
import { describe, expect, it } from "vitest";
import { markStorageDeleted, releaseBuildContent } from "./build-deletion-steps.ts";
import { recordingDialect } from "./test-fixtures/recording-dialect.ts";

const LOCK = "SELECT retention_state FROM builds WHERE project_id = p AND id = 1 FOR UPDATE";
const READ =
  "SELECT content_released_at, storage_deleted_at FROM build_deletions WHERE build_id = 1";

function deleting(steps: { content_released_at?: string; storage_deleted_at?: string }) {
  return recordingDialect((statement) =>
    statement === LOCK ? [{ retention_state: "deleting" }] : [steps],
  );
}

describe("the recorded steps", () => {
  it("are read in a statement of their own, after the build is locked", async () => {
    const { dialect, steps } = deleting({ content_released_at: "2026-01-01" });
    expect(await releaseBuildContent(dialect, "p", "1", ["h"])).toBe("already-done");
    expect(steps).toEqual([LOCK, READ]);
  });

  it("count as not taken while the build has no progress row", async () => {
    const { dialect } = recordingDialect((statement) =>
      statement === LOCK ? [{ retention_state: "deleting" }] : [],
    );
    expect(await markStorageDeleted(dialect, "p", "1")).toBe("out-of-order");
  });

  it("are not read for a build that is not being deleted", async () => {
    const { dialect, steps } = recordingDialect(() => [{ retention_state: "available" }]);
    expect(await markStorageDeleted(dialect, "p", "1")).toBe("not-deleting");
    expect(steps).toEqual([LOCK]);
  });
});
