import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/** Start the built bin the way a stdio client does: no TTY, closed stdin, no SHELF_* variables. */
function start(args: string[]): ReturnType<typeof spawnSync> {
  const { SHELF_URL: _url, SHELF_TOKEN: _token, SHELF_SLUG: _slug, ...env } = process.env;
  return spawnSync(process.execPath, [BIN, ...args], {
    env,
    input: "",
    encoding: "utf8",
    timeout: 15_000,
  });
}

describe.skipIf(!existsSync(BIN))("storyshelf-mcp without SHELF_URL", () => {
  it.each([[[]], [["--http"]]])("fails fast with one stderr line for %j", (args) => {
    const result = start(args);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    const lines = String(result.stderr).trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/SHELF_URL.*--url.*storyshelf-mcp init/u);
    expect(String(result.stderr)).not.toContain("    at ");
  });
});
