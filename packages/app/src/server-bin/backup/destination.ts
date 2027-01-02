/** Where an archive goes: `--out` names a directory (the file name is generated) or a new file. */
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { OwnEntries } from "./own-entries.ts";
import { archiveName } from "./rotation.ts";
import { isGone } from "./storage-tree.ts";

/** The archive to write. */
export interface Destination {
  /** The directory it goes into (real path: links resolved). */
  dir: string;
  name: string;
}

/** Top-level storage directories that belong to no project. */
export const SHARED_DIRECTORIES = ["content", "derived"];

async function kindOf(path: string): Promise<"directory" | "other" | "absent"> {
  try {
    return (await stat(path)).isDirectory() ? "directory" : "other";
  } catch (error) {
    if (isGone(error)) return "absent";
    throw error;
  }
}

/** Throw when something already has the archive's name: an older archive is never overwritten. */
export async function refuseExisting(destination: Destination): Promise<void> {
  const path = join(destination.dir, destination.name);
  if ((await kindOf(path)) !== "absent") throw new Error(`${path} already exists`);
}

/**
 * The archive `--out` asks for. The directory must exist (a missing one may be a volume that is not
 * mounted), and `--keep` needs a directory, because it rotates generated names.
 */
export async function resolveDestination(
  out: string,
  createdAt: string,
  keep: number | undefined,
): Promise<Destination> {
  const path = resolve(out);
  if ((await kindOf(path)) === "directory") {
    return { dir: await realpath(path), name: archiveName(createdAt) };
  }
  if (keep !== undefined)
    throw new Error(`--keep needs --out to be an existing directory: ${path}`);
  if (/[/\\]$/u.test(out) || (await kindOf(dirname(path))) !== "directory") {
    throw new Error(`The directory for the archive does not exist: ${path}`);
  }
  return { dir: await realpath(dirname(path)), name: basename(path) };
}

/** Throw when the archives or the database are among stored objects: leaving those out would lose them. */
export function refuseStorageDirectory(own: OwnEntries, projectIds: readonly string[]): void {
  const stored = new Set([...SHARED_DIRECTORIES, ...projectIds]);
  const archives = own.archives.find((name) => stored.has(name));
  if (archives !== undefined) {
    throw new Error(
      `--out is inside "${archives}", a directory of stored objects. Give the archives a directory of their own`,
    );
  }
  const database = own.database.find((name) => stored.has(name));
  if (database !== undefined) {
    throw new Error(
      `The database is inside "${database}", a directory of stored objects. Stop the server and give the database a directory of its own`,
    );
  }
}
