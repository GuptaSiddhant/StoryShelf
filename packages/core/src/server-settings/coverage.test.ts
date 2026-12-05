/**
 * Every `SHELF_*` name the code reads is a registry setting or on the non-config list, and every name
 * the registry or the list carries is read somewhere (ADR 0056). The scan is #1557's
 * (`scripts/setting-names.mjs`), shared with the docs check.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isSettingsCode, settingNameReads } from "../../../../scripts/setting-names.mjs";
import { OPERATOR_SETTINGS } from "../config-env.ts";
import { NON_CONFIG_NAMES } from "./non-config.ts";
import { FILE_SETTINGS, REGISTRY_ENV_NAMES, SERVER_SETTINGS } from "./registry.ts";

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
/**
 * The operator limits are read through the registry itself (`parsedOperatorSettings`), and every
 * non-secret name through it too by `config migrate` (`migrateEnvironment`), which turns them into
 * the file the image reads instead (ADR 0056, decision 7).
 */
const READ_BY_REGISTRY = new Set<string>([
  ...OPERATOR_SETTINGS.map(({ name }) => name),
  ...FILE_SETTINGS.flatMap((setting) => setting.env),
]);

function trackedFiles(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "" && !path.startsWith(REGISTRY_DIR));
}

/** `envNameOf("key")` or `serverSetting("key")`: code that takes a row's names from the registry. */
const KEY_READ = /\b(?:envNameOf|serverSetting)\(\s*["'`](?<key>[\w.[\]]+)["'`]/gu;

const FILES = trackedFiles();
const readText = (path: string): string => readFileSync(join(ROOT, path), "utf8");
const READS = settingNameReads(FILES, readText);

/** The environment names of every row code reads through the registry. */
function namesReadThroughRegistry(): Set<string> {
  const keys = new Set(
    FILES.filter((path) => isSettingsCode(path)).flatMap((path) =>
      [...readText(path).matchAll(KEY_READ)].map((match) => match.groups?.["key"] ?? ""),
    ),
  );
  return new Set(
    SERVER_SETTINGS.filter((setting) => keys.has(setting.key)).flatMap((setting) => setting.env),
  );
}

/** Names read by quoting them, or through `envNameOf`, or as operator limits. */
const READ = new Set([...READS.keys(), ...namesReadThroughRegistry(), ...READ_BY_REGISTRY]);
const NON_CONFIG = new Set<string>(NON_CONFIG_NAMES.map(({ name }) => name));

describe("server settings coverage", () => {
  it("scans the server's code", () => {
    expect(READS.get("SHELF_SMTP_HOST")).toContain("packages/core/src/integrations/email/smtp.ts");
    expect(READS.size).toBeGreaterThan(50);
    // The image takes its secrets' names from the registry (`envNameOf`).
    expect(namesReadThroughRegistry().has("SHELF_REMOTE_BROWSER_TOKEN")).toBe(true);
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
      .filter((name) => !READ.has(name));
    expect(listed).toEqual([]);
  });
});
