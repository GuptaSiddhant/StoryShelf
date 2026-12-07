import { loadServerConfig, REMOVED_SETTINGS, RENAMED_SETTINGS } from "@storyshelf/core/config";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every deploy runs `flyctl deploy --config apps/fly-app/fly.toml` from the repository root, and
 * flyctl reads a `[[files]]` `local_path` from the directory it runs in. The v0.20.0 deploy failed
 * on a path written relative to this folder. The v0.21.0 deploy failed because `[env]` set the same
 * settings as the file `[[files]]` delivers (#1088).
 */
// vitest runs from this package folder.
const root = resolve("..", "..");
const toml = readFileSync("fly.toml", "utf8");
const dockerfile = readFileSync("Dockerfile", "utf8");

function localPaths(text: string): string[] {
  return [...text.matchAll(/^local_path\s*=\s*'(?<path>[^']+)'/gmu)].map(
    (match) => match.groups?.["path"] ?? "",
  );
}

/** The `[env]` table of fly.toml as name → value (single-quoted values, one per line). */
function flyEnv(text: string): Record<string, string> {
  const table = /^\[env\]\n(?<body>(?:(?!\[).*\n)*)/mu.exec(text)?.groups?.["body"] ?? "";
  return Object.fromEntries(
    [...table.matchAll(/^(?<name>[A-Z0-9_]+)\s*=\s*'(?<value>[^']*)'/gmu)].map((match) => [
      match.groups?.["name"] ?? "",
      match.groups?.["value"] ?? "",
    ]),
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

describe("fly.toml [env] and the Dockerfile (#1088)", () => {
  it("reads the [env] table", () => {
    expect(flyEnv(toml)).toMatchObject({ PORT: "3000" });
  });

  it("sets no StoryShelf setting: they are all in storyshelf.server.jsonc", () => {
    const shelf = Object.keys(flyEnv(toml)).filter((name) => name.startsWith("SHELF_"));
    expect(shelf).toEqual([]);
  });

  it("bakes no retired or renamed variable into the image", () => {
    const names = [...dockerfile.matchAll(/^ENV\s+(?<name>[A-Z0-9_]+)=/gmu)].map(
      (match) => match.groups?.["name"] ?? "",
    );
    const retired = names.filter((name) => name in REMOVED_SETTINGS || name in RENAMED_SETTINGS);
    expect(retired).toEqual([]);
  });

  it("delivers a file the loader accepts beside that environment", async () => {
    const [path] = localPaths(toml);
    const loaded = await loadServerConfig(
      { ...flyEnv(toml), SHELF_SERVER_CONFIG: join(root, path) },
      { projectDir: ".", imagePath: join(root, ".tmp", "no-such-file") },
    );
    expect(loaded.origin).toBe("env-path");
    expect(loaded.file).toMatchObject({ publicBaseUrl: "https://storyshelf.fly.dev" });
  });
});

describe("storyshelf.server.jsonc", () => {
  it("holds no REPLACE-ME placeholder: the demo refuses to boot on one", () => {
    const [path] = localPaths(toml);
    const text = readFileSync(join(root, path), "utf8");
    const lines = text.split("\n").filter((line) => line.includes('"REPLACE-ME'));
    expect(lines).toEqual([]);
  });
});
