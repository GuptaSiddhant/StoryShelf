#!/usr/bin/env node
/**
 * Check that the settings the docs name are settings the code reads (#1557).
 *
 * A copied name that no code reads is silently ignored. This collects every `SHELF_*` name, and every
 * UPPER_SNAKE name in inline code or inside a fenced snippet, from `apps/website/src/content/docs/**`
 * and `README.md`, and fails when a name is neither read by code nor an allowed platform name.
 * Wildcard prose such as `SHELF_SMTP_*` is fine.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const DOC_ROOT = "apps/website/src/content/docs/";
/** Pages that record history: they name settings that no longer exist on purpose. */
const HISTORICAL = new Set([
  "apps/website/src/content/docs/changelog.md",
  "apps/website/src/content/docs/guides/upgrading.md",
]);
/** Pages operators copy settings from: a bare UPPER_SNAKE name in prose is checked here too. */
const OPERATOR_PAGE =
  /^(?:README\.md|apps\/website\/src\/content\/docs\/guides\/deployment(?:\.md|\/))/u;
/** Where code reads settings: sources, the server image, and the Terraform modules. */
const CODE_PATH = /^(?:packages\/[^/]+\/src\/|apps\/[^/]+\/|deploy\/|\.github\/emulated-cloud\/)/u;
const CODE_EXTENSION = /\.(?:ts|tsx|mjs|js|tf|tftpl|sh)$/u;
/** Renamed settings are never read; they live in this file only so boot can refuse them. */
const RENAMES_FILE = "packages/common/src/settings/renames.ts";
const NAME_PATTERN = "SHELF_[A-Z0-9]+(?:_[A-Z0-9]+)*";
/** A string that is exactly a name (the closing quote follows it), or `env.NAME`. */
const CODE_READ = new RegExp(
  `(?:(?<quote>["'\`])(?<quoted>${NAME_PATTERN})\\k<quote>|\\benv\\.(?<member>${NAME_PATTERN})\\b)`,
  "gu",
);
const SHELF_NAME = /\bSHELF_[A-Z0-9]+(?:_[A-Z0-9]+)*\b(?!_?\*)/gu;
const BARE_NAME = /(?<![\w/.-])(?<value>[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?![\w-])/gu;
const SNIPPET_NAME =
  /^\s*(?:#\s*)?(?:-\s+)?(?:export\s+)?(?:-e\s+|--env\s+)?(?<name>[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)(?:=|:\s)/u;
const SNIPPET_FLAG = /(?:^|\s)(?:-e|--env)\s+(?<value>[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/gu;

/** Platform and SDK names the docs may use without StoryShelf reading them. */
const ALLOWED_EXACT = new Set([
  "DATABASE_URL",
  "PORT",
  "HOST",
  "NODE_ENV",
  "NODE_OPTIONS",
  "NODE_EXTRA_CA_CERTS",
  "PATH",
  "HOME",
  "CI",
  "PGSSLMODE",
  "PLAYWRIGHT_SERVICE_URL",
  "PLAYWRIGHT_SERVICE_ACCESS_TOKEN",
  "PLAYWRIGHT_BROWSERS_PATH",
  "STORYSHELF_TOKEN",
  "STORYSHELF_URL",
  // A shell variable in the API guide's curl example, and a Cloud SQL SSL mode.
  "UPLOAD_URL",
  "ENCRYPTED_ONLY",
  "CODE_OF_CONDUCT",
]);
const ALLOWED_PREFIXES = [
  "AWS_",
  "AZURE_",
  "ARM_",
  "GOOGLE_",
  "GCP_",
  "GITHUB_",
  "GITLAB_",
  "CLOUDFLARE_",
  "VERCEL_",
  "FLY_",
  "RAILWAY_",
  "RENDER_",
  "NETLIFY_",
  "OTEL_",
  "TF_",
  "HTTP_",
  "HTTPS_",
  "NPM_",
  "PNPM_",
  "DOCKER_",
  "CHROMATIC_",
  "STORYBOOK_",
  "KUBERNETES_",
];

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 })
    .split("\0")
    .filter(Boolean);
}

function readText(path) {
  return readFileSync(join(root, path), "utf8");
}

function isAllowed(name) {
  return ALLOWED_EXACT.has(name) || ALLOWED_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** Every `SHELF_*` name that code, the image or Terraform mentions, minus the renamed ones. */
/** The source without its comments, so a comment naming a removed setting authorizes nothing. */
function withoutComments(path, text) {
  const noBlocks = text.replaceAll(/\/\*[\s\S]*?\*\//gu, "");
  const marker = /\.(?:tf|tftpl|sh)$/u.test(path) ? /(?<=^|\s)#.*$/gmu : /(?<![:"'`\w])\/\/.*$/gmu;
  return noBlocks.replaceAll(marker, "");
}

function namesReadByCode(files) {
  const known = new Set();
  for (const path of files) {
    if (!CODE_PATH.test(path) || !CODE_EXTENSION.test(path) || path === RENAMES_FILE) {
      continue;
    }
    if (path.includes("node_modules/") || /\.test\.|\/fixtures?\//u.test(path)) {
      continue;
    }
    for (const match of withoutComments(path, readText(path)).matchAll(CODE_READ)) {
      known.add(match.groups.quoted ?? match.groups.member);
    }
  }
  return known;
}

/** A name with an optional `_FILE` form is read when its base is. */
function isRead(name, known) {
  return known.has(name) || (name.endsWith("_FILE") && known.has(name.slice(0, -5)));
}

/** Names a snippet line assigns or passes with `-e`. */
function snippetNames(line, operatorPage) {
  const names = [...line.matchAll(SNIPPET_FLAG)].map((match) => match[1]);
  const found = SNIPPET_NAME.exec(line);
  const assigned = found?.[0].includes("=") || operatorPage ? found?.groups?.name : undefined;
  return assigned === undefined ? names : [...names, assigned];
}

/** Names a docs line mentions: `SHELF_*` anywhere, UPPER_SNAKE in a snippet or on an operator page. */
function namesOnLine(line, inFence, operatorPage) {
  const names = [...line.matchAll(SHELF_NAME)].map((match) => match[0]);
  if (operatorPage) {
    names.push(...[...line.matchAll(BARE_NAME)].map((match) => match[1]));
  }
  return new Set(inFence ? [...names, ...snippetNames(line, operatorPage)] : names);
}

/** The open fence after `line`: closes only on the same character, at least as long, nothing after it. */
function nextFence(fence, line) {
  const marker = /^ {0,3}(?<run>`{3,}|~{3,})(?<rest>.*)$/u.exec(line)?.groups;
  if (marker === undefined) {
    return fence;
  }
  if (fence === "") {
    return marker.run;
  }
  const closes =
    marker.run[0] === fence[0] && marker.run.length >= fence.length && marker.rest.trim() === "";
  return closes ? "" : fence;
}

function mentionsIn(path) {
  const found = [];
  let fence = "";
  for (const [index, line] of readText(path).split("\n").entries()) {
    fence = nextFence(fence, line);
    for (const name of namesOnLine(line, fence !== "", OPERATOR_PAGE.test(path))) {
      found.push({ name, location: `${path}:${index + 1}` });
    }
  }
  return found;
}

function docFiles(files) {
  return files.filter(
    (path) =>
      ((path.startsWith(DOC_ROOT) && /\.mdx?$/u.test(path)) || path === "README.md") &&
      !HISTORICAL.has(path),
  );
}

const files = git(["ls-files", "-z"]);
const known = namesReadByCode(files);
const errors = [];
for (const path of docFiles(files)) {
  for (const { name, location } of mentionsIn(path)) {
    if (!isAllowed(name) && !isRead(name, known)) {
      errors.push(`${location}: ${name} is not read by any code; use a real setting name`);
    }
  }
}

if (errors.length > 0) {
  process.stderr.write(`Doc settings check failed (${errors.length}):\n`);
  for (const error of errors) {
    process.stderr.write(`  ${error}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(`Doc settings check passed: ${known.size} settings read by code.\n`);
}
