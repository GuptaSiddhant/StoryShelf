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

/** Start the bin the way a stdio client does: closed stdin, no SHELF_* variables. */
function start(args: string[]): ReturnType<typeof spawnSync> {
  const { SHELF_URL: _url, SHELF_TOKEN: _token, SHELF_SLUG: _slug, ...env } = process.env;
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
