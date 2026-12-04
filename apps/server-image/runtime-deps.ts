import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { parseSync } from "rolldown/utils";

/** Bare imports by package name, each with the files that load it. */
export interface BareImports {
  /** Loads that must resolve: static imports, and any load outside a `try` block. */
  mandatory: Map<string, Set<string>>;
  /** `require()`, `require.resolve()` and `import()` inside a `try` block: allowed to fail. */
  guarded: Map<string, Set<string>>;
}

/**
 * The bare module specifiers a built bundle still loads at runtime: static `import`/`export ... from`,
 * a literal `import()`, `require()` and `require.resolve()`. Read from the syntax tree, so a string,
 * a comment or a doc example that merely looks like an import is never counted. Returns the package
 * name of each specifier (`pino/file` is `pino`, `@img/sharp-linux-x64/lib` is `@img/sharp-linux-x64`),
 * split by whether the load sits in a `try` block, so a caller can tell an optional load from a mandatory one.
 */
export function bareImportsOf(dir: string): BareImports {
  const found: BareImports = { mandatory: new Map(), guarded: new Map() };
  for (const file of readdirSync(dir).filter((name) => /\.m?js$/u.test(name))) {
    const { program, errors } = parseSync(file, readFileSync(join(dir, file), "utf8"));
    if (errors.length > 0) throw new Error(`${file}: ${errors[0]?.message ?? "parse error"}`);
    for (const { specifier, guarded } of specifiersIn(program)) {
      const name = packageNameOf(specifier);
      if (name === undefined) continue;
      const into = guarded ? found.guarded : found.mandatory;
      into.set(name, (into.get(name) ?? new Set()).add(file));
    }
  }
  return found;
}

/** `undefined` for a relative path, an absolute path or a Node built-in. */
export function packageNameOf(specifier: string): string | undefined {
  const bare = specifier.replace(/^node:/u, "");
  if (specifier.startsWith("node:") || builtinModules.includes(bare)) return undefined;
  if (/^[./]/u.test(specifier) || specifier === "") return undefined;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** The few ESTree fields read here; every other field of a node is left alone. */
interface Node {
  type?: string;
  name?: string;
  value?: unknown;
  source?: Node;
  callee?: Node;
  arguments?: Node[];
  object?: Node;
  property?: Node;
  init?: Node;
  block?: Node;
  handler?: Node | null;
  id?: Node;
}

function* specifiersIn(root: unknown): Generator<{ specifier: string; guarded: boolean }> {
  const nodes = [...nodesOf(root)];
  const requires = new Set(["require", ...requireAliases(nodes)]);
  // The `block` of a `try` that has a `catch` is the guarded part; its `catch` and `finally` are not,
  // and a `try`/`finally` with no `catch` guards nothing. Whether the `catch` really handles the
  // failure (it may rethrow) is beyond a syntax scan: the exemption stays limited to named packages.
  const guarded = new Set<Node>();
  for (const tried of nodes.filter((node) => node.type === "TryStatement" && node.handler)) {
    for (const inside of nodesOf(tried.block)) guarded.add(inside);
  }
  for (const node of nodes) {
    const specifier = specifierOf(node, requires);
    if (specifier !== undefined) yield { specifier, guarded: guarded.has(node) };
  }
}

function* nodesOf(root: unknown): Generator<Node> {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) stack.push(...(value as readonly unknown[]));
    else if (value !== null && typeof value === "object") {
      yield value;
      stack.push(...Object.values(value as Record<string, unknown>));
    }
  }
}

/** Names bound to `createRequire(...)`: calling one is a `require`. */
function requireAliases(nodes: Node[]): string[] {
  return nodes
    .filter((node) => node.type === "VariableDeclarator" && isCreateRequire(node.init))
    .map((node) => node.id?.name)
    .filter((name): name is string => name !== undefined);
}

function isCreateRequire(node: Node | undefined): boolean {
  return node?.type === "CallExpression" && node.callee?.name === "createRequire";
}

function literal(node: Node | undefined): string | undefined {
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : undefined;
}

function specifierOf(node: Node, requires: Set<string>): string | undefined {
  if (node.type === "CallExpression") {
    return isRequire(node.callee, requires) ? literal(node.arguments?.[0]) : undefined;
  }
  const isModuleSyntax =
    node.type === "ImportDeclaration" ||
    node.type === "ExportAllDeclaration" ||
    node.type === "ExportNamedDeclaration" ||
    node.type === "ImportExpression";
  return isModuleSyntax ? literal(node.source) : undefined;
}

/** A call of `require`, of a `createRequire(...)` result, or `.resolve` on either or on `import.meta`. */
function isRequire(callee: Node | undefined, requires: Set<string>): boolean {
  if (callee?.type === "Identifier") return requires.has(callee.name ?? "");
  if (callee?.type === "CallExpression") return isCreateRequire(callee);
  if (callee?.type !== "MemberExpression" || callee.property?.name !== "resolve") return false;
  return (
    isRequire(callee.object, requires) ||
    isCreateRequire(callee.object) ||
    callee.object?.type === "MetaProperty"
  );
}
