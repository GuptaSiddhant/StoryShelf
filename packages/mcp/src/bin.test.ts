import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

/** The bin's source: Node 24 runs it as is, so this never depends on a prior build of the package. */
const BIN = fileURLToPath(new URL("index.ts", import.meta.url));
const project = mkdtempSync(join(tmpdir(), "storyshelf-mcp-bin-"));
mkdirSync(join(project, "src"));
writeFileSync(join(project, "src", "index.ts"), "");

afterAll(() => {
  rmSync(project, { recursive: true, force: true });
});

/** A name the bin reads as a setting: `SHELF_*`, and the old `STORYSHELF_*` names it refuses. */
const isShelfSetting = (name: string): boolean =>
  name.startsWith("SHELF_") || name.startsWith("STORYSHELF_");

/** Start the bin the way a stdio client does: closed stdin, no StoryShelf settings inherited. */
function start(args: string[]): ReturnType<typeof spawnSync> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !isShelfSetting(name)),
  );
  return spawnSync(process.execPath, [BIN, ...args], {
    env,
    input: "",
    encoding: "utf8",
    timeout: 20_000,
  });
}

describe("storyshelf-mcp without SHELF_URL", () => {
  it.each([[[]], [["--http"]], [["serve", "--dir", project]]])(
    "fails fast with one stderr line for %j",
    (args) => {
      const result = start(args);
      expect(result.status).toBe(1);
      expect(result.stdout).toBe("");
      const lines = String(result.stderr).trim().split("\n");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/SHELF_URL.*--url.*storyshelf-mcp init/u);
    },
  );
});
