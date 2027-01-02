import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { syncDirectory } from "./sync-directory.ts";

describe("syncDirectory", () => {
  it("never throws, whether or not the directory can be flushed", async () => {
    await expect(syncDirectory(tmpdir())).resolves.toBeUndefined();
    const missing = join(tmpdir(), "storyshelf-nothing-here");
    await expect(syncDirectory(missing)).resolves.toBeUndefined();
  });
});
