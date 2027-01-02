/** What sits at the top of a storage directory without being storage: the database and the archives. */
import { readdir, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import type { DataLocation } from "./data-location.ts";

/** Top-level names of the storage directory that are never stored objects. */
export interface OwnEntries {
  /** What holds the archives, when they are in a directory below the storage directory. */
  archives: string[];
  /** What holds the database, when it is in a directory below the storage directory. */
  database: string[];
  /** The database's own file names, for when it is at the top itself. */
  files: string[];
}

/** True when `path` is `dir` or below it; both are real paths. */
function contains(dir: string, path: string): boolean {
  const below = relative(dir, path);
  return !isAbsolute(below) && below.split(sep)[0] !== "..";
}

async function realpathOf(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch {
    return undefined;
  }
}

/**
 * The top-level entries of `root` that lead to `dir`, by real path: a link to it counts as well. None
 * when `dir` is elsewhere or is `root`. A link to something around `root` is not one: it leads to
 * the stored objects too.
 */
async function entriesLeadingTo(root: string, dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    // oxlint-disable-next-line no-await-in-loop -- a handful of entries
    const real = await realpathOf(join(root, entry.name));
    if (real !== undefined && contains(real, dir) && !contains(real, root)) found.push(entry.name);
  }
  return found;
}

/** The entries of `location`'s storage directory that hold its database and the archives in `archiveDir`. */
export async function findOwnEntries(
  location: DataLocation,
  archiveDir: string,
): Promise<OwnEntries> {
  const root = await realpath(location.storage);
  const database = basename(location.database);
  return {
    archives: await entriesLeadingTo(root, await realpath(archiveDir)),
    database: await entriesLeadingTo(root, await realpath(dirname(location.database))),
    files: ["", "-wal", "-shm", "-journal"].map((end) => database + end),
  };
}

/** Every name in `own`. */
export function ownNames(own: OwnEntries): string[] {
  return [...own.archives, ...own.database, ...own.files];
}
