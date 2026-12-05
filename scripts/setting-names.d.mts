/** Types of `setting-names.mjs`, for the TypeScript tests that import it. */
export function isSettingsCode(path: string): boolean;
export function settingNameReads(
  files: readonly string[],
  readText: (path: string) => string,
): Map<string, string[]>;
export function namesReadByCode(
  files: readonly string[],
  readText: (path: string) => string,
): Set<string>;
