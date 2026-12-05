/**
 * Validation of a parsed config file against the registry's zod schemas (ADR 0056, decision 4). An
 * unknown key, a wrong type, a secret or secret-shaped key, and a URL carrying a credential each
 * refuse with the key path; zod's own messages are not used, because some quote the input.
 */
import type { z } from "zod";
import { credentialPaths, isSecretShapedKey } from "./file-credentials.ts";
import { ServerConfigError } from "./file-errors.ts";
import { PROTOTYPE_KEYS } from "./file-parse.ts";
import { SETTING_TREE, type SettingNode } from "./file-tree.ts";
import type { ServerSetting } from "./types.ts";

/** A validated config file: the parsed object, without `$schema`. Every key is optional. */
export type ServerConfigFile = Readonly<Record<string, unknown>>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function joinPath(path: string, key: string): string {
  return path === "" ? key : `${path}.${key}`;
}

/** One zod issue as a line: where inside the value, and what was expected, never what was found. */
function issueLine(path: string, issue: z.core.$ZodIssue): string {
  const inner = issue.path.map((part) =>
    typeof part === "number" ? `[${part}]` : `.${String(part)}`,
  );
  const expected =
    "expected" in issue && issue.expected !== undefined
      ? `, expected ${String(issue.expected)}`
      : "";
  return `${path}${inner.join("")}: invalid value (${issue.code}${expected})`;
}

function secretLine(path: string, setting: ServerSetting): string {
  const names = setting.env.length > 0 ? ` (${setting.env.join(", ")})` : "";
  return `${path}: a secret, which stays in the environment${names}, never in the file`;
}

/** The problems of one setting's value. */
function leafProblems(path: string, setting: ServerSetting, value: unknown): string[] {
  if (setting.secret) return [secretLine(path, setting)];
  const parsed = setting.schema.safeParse(value);
  const invalid = parsed.success ? [] : parsed.error.issues.map((issue) => issueLine(path, issue));
  const credentials = credentialPaths(value, path).map(
    (at) =>
      `${at}: the URL carries a credential (user info or a secret-named query parameter); put it in a secret variable`,
  );
  return [...invalid, ...credentials];
}

/** The problems of a `name[]` list: an array of objects, each naming its `kind`. */
function listProblems(path: string, node: SettingNode, value: unknown): string[] {
  if (!Array.isArray(value)) return [`${path}: invalid value (expected a list of objects)`];
  return value.flatMap((item, index) => {
    const at = `${path}[${index}]`;
    if (!isPlainObject(item)) return [`${at}: invalid value (expected an object)`];
    const kind = node.children.has("kind") && !("kind" in item) ? [`${at}.kind: required`] : [];
    return [...kind, ...objectProblems(at, node, item)];
  });
}

/** The problems of `value` at `path`, where the tree has `node`. */
function nodeProblems(path: string, node: SettingNode, value: unknown): string[] {
  if (node.leaf !== undefined) return leafProblems(path, node.leaf, value);
  if (node.list) return listProblems(path, node, value);
  if (!isPlainObject(value)) return [`${path}: invalid value (expected an object)`];
  return objectProblems(path, node, value);
}

/** The problems of one key of an object. */
function keyProblems(path: string, node: SettingNode, key: string, value: unknown): string[] {
  const at = joinPath(path, key);
  const child = PROTOTYPE_KEYS.has(key) ? undefined : node.children.get(key);
  if (child === undefined) {
    return isSecretShapedKey(key)
      ? [`${at}: a secret-shaped key; secrets stay in the environment, never in the file`]
      : [`${at}: unknown key`];
  }
  return nodeProblems(at, child, value);
}

function objectProblems(path: string, node: SettingNode, value: Record<string, unknown>): string[] {
  return Object.entries(value).flatMap(([key, item]) => keyProblems(path, node, key, item));
}

/** The problems of the top level: `$schema` is the one key outside the registry. */
function rootProblems(raw: Record<string, unknown>): string[] {
  const { $schema: schema, ...rest } = raw;
  const own =
    schema === undefined || typeof schema === "string"
      ? []
      : ["$schema: invalid value (expected string)"];
  return [...own, ...objectProblems("", SETTING_TREE, rest)];
}

/**
 * Validate a parsed config file. Returns the file without `$schema`; refuses with every problem at
 * once, each naming a key path (`origin` names the file).
 */
export function validateServerConfig(
  raw: Record<string, unknown>,
  origin: string,
): ServerConfigFile {
  const problems = rootProblems(raw);
  if (problems.length > 0) throw new ServerConfigError(origin, problems);
  const { $schema: _schema, ...file } = raw;
  return file;
}
