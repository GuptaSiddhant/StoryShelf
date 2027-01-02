/**
 * The stored objects inside a local storage directory.
 *
 * That directory is often the whole data directory (the stock image, the dev server and scaffolded
 * servers), so it also holds the database, the capture scratch and whatever the operator put there.
 * Every storage key has a top-level directory (`content/`, `derived/`, `<project>/`), so the objects
 * are what is below the top-level directories; loose top-level files and dot-directories are not.
 */
import type { Dirent } from "node:fs";
import { opendir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

/** What is at the top of a storage directory. */
export interface StorageTop {
  /** Directories that hold stored objects. */
  directories: string[];
  /** Everything else: not storage. */
  others: string[];
}

/** Volume roots have this directory (ext4's recovery area); it is never StoryShelf's. */
const LOST_AND_FOUND = "lost+found";

/** The temporary file of a write in progress (`createLocalStorage`): renamed or removed by its writer. */
const PARTIAL_WRITE = /^\..+\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.tmp$/u;

function notStorable(path: string): Error {
  return new Error(
    `${path} is not a regular file or directory. Storage holds only those, and a backup that followed or left out a link could miss data`,
  );
}

/** True for a link to a directory: an operator may have moved a project to another disk this way. */
async function linksToDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function isStorageDirectory(root: string, entry: Dirent): Promise<boolean> {
  if (entry.name.startsWith(".") || entry.name === LOST_AND_FOUND) return false;
  const path = join(root, entry.name);
  if (entry.isSymbolicLink() && (await linksToDirectory(path))) throw notStorable(path);
  return entry.isDirectory();
}

/** Sort the top level of `root` into storage and the rest; the directories in `exclude` are the rest. */
export async function readStorageTop(
  root: string,
  exclude: readonly string[] = [],
): Promise<StorageTop> {
  const top: StorageTop = { directories: [], others: [] };
  for (const entry of await readdir(root, { withFileTypes: true })) {
    // oxlint-disable-next-line no-await-in-loop -- a handful of entries; only links need a lookup
    const stored = !exclude.includes(entry.name) && (await isStorageDirectory(root, entry));
    (stored ? top.directories : top.others).push(entry.name);
  }
  return top;
}

/** True when `error` says the path is gone. */
export function isGone(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

/** The entries of `dir`; none when it was removed since its parent was read. */
async function* entriesOf(dir: string): AsyncGenerator<Dirent> {
  try {
    yield* await opendir(dir);
  } catch (error) {
    if (!isGone(error)) throw error;
  }
}

/**
 * The keys (`/`-separated) of every file below `directory` of `root`, one at a time: the tree is
 * never held in memory. Throws on a link or a special file.
 */
export async function* storageKeys(root: string, directory: string): AsyncGenerator<string> {
  for await (const entry of entriesOf(join(root, directory))) {
    const key = `${directory}/${entry.name}`;
    if (entry.isDirectory()) yield* storageKeys(root, key);
    else if (!entry.isFile()) throw notStorable(join(root, key));
    else if (!PARTIAL_WRITE.test(entry.name)) yield key;
  }
}
