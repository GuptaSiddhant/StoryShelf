import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every deploy runs `flyctl deploy --config apps/fly-app/fly.toml` from the repository root, and
 * flyctl reads a `[[files]]` `local_path` from the directory it runs in. The v0.20.0 deploy failed
 * on a path written relative to this folder.
 */
// vitest runs from this package folder.
const root = resolve("..", "..");
const toml = readFileSync("fly.toml", "utf8");

function localPaths(text: string): string[] {
  return [...text.matchAll(/^local_path\s*=\s*'(?<path>[^']+)'/gmu)].map(
    (match) => match.groups?.["path"] ?? "",
  );
}

describe("fly.toml [[files]]", () => {
  it("names at least one file", () => {
    expect(localPaths(toml).length).toBeGreaterThan(0);
  });

  it("names each local file from the repository root, where every deploy runs", () => {
    for (const path of localPaths(toml)) {
      expect(existsSync(join(root, path)), path).toBe(true);
    }
  });
});
