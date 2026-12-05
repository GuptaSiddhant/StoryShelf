/**
 * Which `SHELF_*` names the code reads (#1557), shared by the docs check (`check-doc-settings.mjs`)
 * and the server settings registry's coverage test (`packages/core/src/server-settings`, ADR 0056).
 * A name counts as read when it appears as a whole quoted string, or as `env.NAME`, outside a comment.
 */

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

/** The source without its comments, so a comment naming a removed setting authorizes nothing. */
function withoutComments(path, text) {
  const noBlocks = text.replaceAll(/\/\*[\s\S]*?\*\//gu, "");
  const marker = /\.(?:tf|tftpl|sh)$/u.test(path) ? /(?<=^|\s)#.*$/gmu : /(?<![:"'`\w])\/\/.*$/gmu;
  return noBlocks.replaceAll(marker, "");
}

/** Whether `path` (repository-relative) is code the scan reads. */
export function isSettingsCode(path) {
  if (!CODE_PATH.test(path) || !CODE_EXTENSION.test(path) || path === RENAMES_FILE) {
    return false;
  }
  return !path.includes("node_modules/") && !/\.test\.|\/fixtures?\//u.test(path);
}

/**
 * Every `SHELF_*` name that code, the image or Terraform mentions, minus the renamed ones, mapped to
 * the files that mention it. `files` are repository-relative; `readText` reads one.
 */
export function settingNameReads(files, readText) {
  const reads = new Map();
  for (const path of files.filter((file) => isSettingsCode(file))) {
    for (const match of withoutComments(path, readText(path)).matchAll(CODE_READ)) {
      const name = match.groups.quoted ?? match.groups.member;
      reads.set(name, [...(reads.get(name) ?? []), path]);
    }
  }
  return reads;
}

/** The names of {@link settingNameReads}. */
export function namesReadByCode(files, readText) {
  return new Set(settingNameReads(files, readText).keys());
}
