/**
 * JSONC parsing of `storyshelf.server.jsonc` (ADR 0056, decision 1): comments and trailing commas
 * are allowed. A syntax error, a duplicate key or a top level that is not an object refuses with
 * the position or the key path, never the text around it.
 */
import {
  getNodeValue,
  type Node,
  parseTree,
  type ParseError,
  printParseErrorCode,
} from "jsonc-parser";
import { ServerConfigError } from "./file-errors.ts";

/** Keys that would reach an object's prototype once parsed; refused as unknown wherever they appear. */
export const PROTOTYPE_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** `line:column` (1-based) of `offset` in `text`. */
function positionOf(text: string, offset: number): string {
  const before = text.slice(0, offset).split("\n");
  return `${before.length}:${(before.at(-1)?.length ?? 0) + 1}`;
}

function syntaxProblems(text: string, errors: readonly ParseError[]): string[] {
  return errors.map(
    (error) => `line ${positionOf(text, error.offset)}: ${printParseErrorCode(error.error)}`,
  );
}

/** The property name of a `property` node. */
function keyOf(property: Node): string {
  return String(property.children?.[0]?.value ?? "");
}

/** The path of a child under `path`, as the refusals print it. */
function childPath(path: string, key: string | number): string {
  if (typeof key === "number") return `${path}[${key}]`;
  return path === "" ? key : `${path}.${key}`;
}

/** Duplicate and prototype keys anywhere under `node`, as key paths. */
function keyProblems(node: Node, path: string): string[] {
  if (node.type === "array") {
    return (node.children ?? []).flatMap((item, index) =>
      keyProblems(item, childPath(path, index)),
    );
  }
  if (node.type !== "object") return [];
  const seen = new Set<string>();
  return (node.children ?? []).flatMap((property) => {
    const key = keyOf(property);
    const at = childPath(path, key);
    const own: string[] = PROTOTYPE_KEYS.has(key)
      ? [`${at}: unknown key`]
      : seen.has(key)
        ? [`${at}: set more than once`]
        : [];
    seen.add(key);
    const value = property.children?.[1];
    if (value !== undefined) own.push(...keyProblems(value, at));
    return own;
  });
}

/**
 * Parse `text` (JSON with comments and trailing commas) into its top-level object. A file with no
 * value at all (empty, or comments only) is an empty object. Refuses with a {@link ServerConfigError}
 * naming `origin`.
 */
export function parseServerConfigText(text: string, origin: string): Record<string, unknown> {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, {
    allowTrailingComma: true,
    allowEmptyContent: true,
    disallowComments: false,
  });
  if (errors.length > 0) throw new ServerConfigError(origin, syntaxProblems(text, errors));
  if (root === undefined) return {};
  if (root.type !== "object") {
    throw new ServerConfigError(origin, ["the top level must be an object ({ ... })"]);
  }
  const problems = keyProblems(root, "");
  if (problems.length > 0) throw new ServerConfigError(origin, problems);
  return getNodeValue(root) as Record<string, unknown>;
}
