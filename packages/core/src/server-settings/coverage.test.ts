/**
 * Every `SHELF_*` name the code reads is a registry setting or on the non-config list, and every name
 * the registry or the list carries is read somewhere (ADR 0056). The scan is #1557's
 * (`scripts/setting-names.mjs`), shared with the docs check.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { settingNameReads } from "../../../../scripts/setting-names.mjs";
import { OPERATOR_SETTINGS } from "../config-env.ts";
import { NON_CONFIG_NAMES } from "./non-config.ts";
import { REGISTRY_ENV_NAMES } from "./registry.ts";

const ROOT = join(import.meta.dirname, "../../../..");
/** The registry names every setting: its own files prove nothing about what code reads. */
const REGISTRY_DIR = "packages/core/src/server-settings/";
/**
 * Read where the scan does not look: the config file's location (read from ADR 0056, task 2 on), the
 * capture child's marker (`fork.ts` sets it as an object key) and the bench's entry (`scripts/bench`).
 */
const NOT_SCANNED = new Set([
  "SHELF_SERVER_CONFIG",
  "SHELF_SERVER_CONFIG_JSON",
  "SHELF_ROLE",
  "SHELF_BENCH_CORE_ENTRY",
]);
/** The operator limits are read through the registry itself (`parsedOperatorSettings`). */
const READ_BY_REGISTRY = new Set<string>(OPERATOR_SETTINGS.map(({ name }) => name));

function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "" && !path.startsWith(REGISTRY_DIR));
}

const READS = settingNameReads(trackedFiles(), (path) => readFileSync(join(ROOT, path), "utf8"));
const NON_CONFIG = new Set<string>(NON_CONFIG_NAMES.map(({ name }) => name));

describe("server settings coverage", () => {
  it("scans the server's code", () => {
    expect(READS.get("SHELF_DATABASE_POOL_MAX")).toContain("apps/server-image/env.ts");
    expect(READS.size).toBeGreaterThan(90);
  });

  it("knows every SHELF_* name the code reads", () => {
    const unknown = [...READS]
      .filter(([name]) => !REGISTRY_ENV_NAMES.has(name) && !NON_CONFIG.has(name))
      .map(([name, files]) => `${name} (${[...new Set(files)].join(", ")})`);
    expect(
      unknown,
      "add each to the registry (packages/core/src/server-settings/) or to NON_CONFIG_NAMES",
    ).toEqual([]);
  });

  it("lists no name that no code reads", () => {
    const listed = [...REGISTRY_ENV_NAMES, ...NON_CONFIG]
      .filter((name) => name.startsWith("SHELF_") && !NOT_SCANNED.has(name))
      .filter((name) => !READS.has(name) && !READ_BY_REGISTRY.has(name));
    expect(listed).toEqual([]);
  });
});
