/** Rotating archives in one directory: their generated names, and removing the oldest. */
import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { readArchiveManifest } from "./manifest.ts";

const NAME = /^storyshelf-backup-\d{8}T\d{9}Z\.tar\.gz$/u;

/** The name of an archive started at `createdAt`: names sort by time. */
export function archiveName(createdAt: string): string {
  return `storyshelf-backup-${createdAt.replaceAll(/[-:.]/gu, "")}.tar.gz`;
}

/**
 * Whether `backup` wrote `name`: a regular file with the exact generated name, whose own manifest is
 * complete and was made at the time in the name. Anything else, a renamed or damaged archive
 * included, is not ours to delete.
 */
async function isOwnArchive(dir: string, name: string): Promise<boolean> {
  if (!NAME.test(name)) return false;
  const path = join(dir, name);
  try {
    if (!(await lstat(path)).isFile()) return false;
    const { complete, createdAt } = await readArchiveManifest(path);
    return complete && archiveName(createdAt) === name;
  } catch {
    return false;
  }
}

/**
 * Keep the `keep` newest archives of `dir`, `current` among them whatever its time, and delete the
 * older ones this command wrote. Returns the deleted names.
 */
export async function rotateArchives(
  dir: string,
  keep: number,
  current: string,
): Promise<string[]> {
  const own: string[] = [];
  for (const name of await readdir(dir)) {
    // oxlint-disable-next-line no-await-in-loop -- one small read per archive, never all at once
    if (name !== current && (await isOwnArchive(dir, name))) own.push(name);
  }
  const expired = own.toSorted((a, b) => b.localeCompare(a)).slice(keep - 1);
  // oxlint-disable-next-line no-await-in-loop -- oldest last; stop at the first failure
  for (const name of expired) await rm(join(dir, name));
  return expired;
}
