import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { refuseFullDisk } from "./free-space.ts";

const dir = mkdtempSync(join(tmpdir(), "storyshelf-space-"));
const location = { database: join(dir, "shelf.db"), storage: dir };

describe("refuseFullDisk", () => {
  it("lets through what fits, and refuses what does not, counting both halves", async () => {
    const storage = { files: 1, bytes: 1 };
    await refuseFullDisk(location, { database: { bytes: 1 }, storage });
    const huge = { bytes: Number.MAX_SAFE_INTEGER };
    await expect(refuseFullDisk(location, { database: huge, storage })).rejects.toThrow(
      "Not enough free space",
    );
  });
});
