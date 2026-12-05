#!/usr/bin/env node
/**
 * Check that AGENTS.md and the package lists name things that exist (#1565).
 *
 * 1. Every backticked token in AGENTS.md that looks like code must resolve: a path (has a `/` or a
 *    file extension; `*` and `{a,b}` allowed) must match a tracked file or directory, at the repo root
 *    or under any package (AGENTS.md often writes `store.ts` or `src/ui/` relative to a package); an
 *    identifier (camelCase/PascalCase, or followed by `(`) must appear as a whole word in tracked source.
 *    Shell commands, package names, env names (check-doc-settings.mjs covers those) and prose are skipped.
 * 2. `README.md` and `docs/repo-structure.md` must mention every `packages/*` directory, and
 *    `docs/repo-structure.md` every `apps/*` directory.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const SOURCE_PATHSPECS = ["*.ts", "*.tsx", "*.mts", "*.js", "*.mjs", "*.cjs", "*.json", "*.tf"];

/**
 * Backticked names that look like paths but are not tracked files: a branch pattern, a check name,
 * and the server config file ADR 0056 introduces (named in AGENTS.md before its epic lands).
 */
const NOT_PATHS = new Set(["release/v*", "storyshelf/testing", "storyshelf.server.jsonc"]);
/** The block `turbo` writes into AGENTS.md describes the installed turbo package, not this repo. */
const GENERATED_BLOCK = "# This is NOT the Turborepo you know";
const FILE_EXTENSION = /\.(?:[cm]?[jt]sx?|jsonc?|mdx?|ya?ml|lock|sh|tf|rs|css|toml)$/u;
/** Backticked in AGENTS.md as prose labels (changeset kinds), not as code. */
const PROSE_WORDS = new Set(["Breaking", "Added", "Changed", "Fixed", "Security", "Internal"]);

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

const tracked = git(["ls-files", "-z"]).split("\0").filter(Boolean);

/** Backticked spans outside fenced blocks, with their line numbers. */
function inlineCode(text) {
  const found = [];
  let fenced = false;
  for (const [index, line] of text.split("\n").entries()) {
    if (line.startsWith(GENERATED_BLOCK)) {
      break;
    }
    if (/^\s*(?:```|~~~)/u.test(line)) {
      fenced = !fenced;
    } else if (!fenced) {
      for (const match of line.matchAll(/`(?<code>[^`]+)`/gu)) {
        found.push({ token: match.groups.code, line: index + 1 });
      }
    }
  }
  return found;
}

/** `a/{b,c}/d` becomes `a/b/d` and `a/c/d`. */
function expandBraces(pattern) {
  const match = /\{(?<options>[^{}]*)\}/u.exec(pattern);
  if (match === null) {
    return [pattern];
  }
  const [whole] = match;
  return match.groups.options
    .split(",")
    .flatMap((option) =>
      expandBraces(
        pattern.slice(0, match.index) + option + pattern.slice(match.index + whole.length),
      ),
    );
}

function globToRegex(pattern) {
  const escaped = pattern
    .replaceAll(/[.+^$()|[\]\\]/gu, String.raw`\$&`)
    .replaceAll("**", "\u0000")
    .replaceAll("*", "[^/]*")
    .replaceAll("\u0000", ".*");
  return new RegExp(`(?:^|/)${escaped}(?:/|$)`, "u");
}

function looksLikePath(token) {
  const bare = token.replace(/#.*$/u, "");
  return (bare.includes("/") || FILE_EXTENSION.test(bare)) && !/\s/u.test(bare);
}

/** Package names, URLs, home-relative paths, placeholders and versions are not repo paths. */
function isNotRepoPath(token) {
  return NOT_PATHS.has(token) || /^[@/~$<]|^https?:|^v\d/u.test(token);
}

/** Local state such as `.env`, `.tmp/` and `.turbo/cache` is real but gitignored. */
function isIgnored(path) {
  return [path, `${path}/`].some((candidate) => {
    try {
      git(["check-ignore", "-q", "--", candidate]);
      return true;
    } catch {
      return false;
    }
  });
}

/** `adapter/database`: a subpath a package exports (`./adapter/database`), not a file. */
const exportSubpaths = new Set(
  tracked
    .filter((path) => /^packages\/[^/]+\/package\.json$/u.test(path))
    .flatMap((path) =>
      Object.keys(JSON.parse(readFileSync(join(root, path), "utf8")).exports ?? {}),
    )
    .flatMap((key) =>
      key.startsWith("./") ? [key.slice(2), `${key.slice(2).replace(/\/[^/]*$/u, "")}/*`] : [],
    ),
);

function pathProblem(token) {
  const bare = token.replace(/#.*$/u, "").replace(/\/+$/u, "");
  if (/[<>]/u.test(bare) || isIgnored(bare) || exportSubpaths.has(bare)) {
    return null;
  }
  const found = expandBraces(bare).every((pattern) => {
    const regex = globToRegex(pattern.replace(/^\.\//u, ""));
    return tracked.some((path) => regex.test(path));
  });
  return found ? null : `path \`${token}\` matches no tracked file or directory`;
}

const CAMEL = /[a-z][A-Z]|^[A-Z][a-z]/u;

function symbolsOf(token) {
  const call = /^(?<name>[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\(.*\)$/u.exec(token);
  const bare = call?.groups.name ?? token;
  if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/u.test(bare) || PROSE_WORDS.has(bare)) {
    return [];
  }
  const parts = bare.split(".");
  return parts.filter(
    (part, index) => CAMEL.test(part) || (call !== null && index === parts.length - 1),
  );
}

const symbolCache = new Map();

function symbolExists(symbol) {
  if (!symbolCache.has(symbol)) {
    let found = true;
    try {
      git(["grep", "-qwF", "-e", symbol, "--", ...SOURCE_PATHSPECS]);
    } catch {
      found = false;
    }
    symbolCache.set(symbol, found);
  }
  return symbolCache.get(symbol);
}

function problemsOf(token) {
  if (/\s/u.test(token) || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\*?$/u.test(token)) {
    return [];
  }
  if (looksLikePath(token)) {
    return isNotRepoPath(token) ? [] : [pathProblem(token)].filter((problem) => problem !== null);
  }
  return symbolsOf(token)
    .filter((symbol) => !symbolExists(symbol))
    .map((symbol) => `identifier \`${symbol}\` appears in no tracked source`);
}

function checkAgentsRefs(errors) {
  const seen = new Set();
  for (const { token, line } of inlineCode(readFileSync(join(root, "AGENTS.md"), "utf8"))) {
    for (const problem of problemsOf(token)) {
      if (!seen.has(problem)) {
        seen.add(problem);
        errors.push(`AGENTS.md:${line}: ${problem}`);
      }
    }
  }
}

function directoriesUnder(parent) {
  const names = tracked
    .filter((path) => path.startsWith(`${parent}/`) && path.endsWith("/package.json"))
    .map((path) => path.split("/")[1]);
  return [...new Set(names)].toSorted();
}

/** A directory is mentioned as `parent/name`, or as a tree row (`  name/ …`) in a layout block. */
function mentions(text, parent, name) {
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
  return new RegExp(`${parent}/${escaped}(?![\\w-])|^\\s+${escaped}/\\s`, "mu").test(text);
}

function checkLists(errors) {
  const wanted = [
    ["README.md", ["packages"]],
    ["docs/repo-structure.md", ["packages", "apps"]],
  ];
  for (const [file, parents] of wanted) {
    const text = readFileSync(join(root, file), "utf8");
    for (const parent of parents) {
      const missing = directoriesUnder(parent).filter((name) => !mentions(text, parent, name));
      errors.push(...missing.map((name) => `${file}: does not mention ${parent}/${name}`));
    }
  }
}

const errors = [];
checkAgentsRefs(errors);
checkLists(errors);

if (errors.length > 0) {
  process.stderr.write(`AGENTS.md references check failed (${errors.length}):\n`);
  for (const error of errors) {
    process.stderr.write(`  ${error}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(
    "AGENTS.md references check passed: paths, identifiers and package lists.\n",
  );
}
