/** Where an archive goes: `--out` names a directory (the file name is generated) or a new file. */
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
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

/**
 * The top-level entry of the storage directory that holds the archives, if they are kept inside it
 * (one volume for everything, as in the stock image); `undefined` when they are elsewhere or at the
 * top itself.
 */
export async function archivesInside(storage: string, dir: string): Promise<string | undefined> {
  const [top] = relative(await realpath(storage), dir).split(sep);
  return top === "" || top === ".." ? undefined : top;
}

/** Throw when `top` is a directory of stored objects: leaving it out would lose them. */
export function refuseStorageDirectory(
  top: string | undefined,
  projectIds: readonly string[],
): void {
  if (top !== undefined && [...SHARED_DIRECTORIES, ...projectIds].includes(top)) {
    throw new Error(
      `--out is inside "${top}", a directory of stored objects. Give the archives a directory of their own`,
    );
  }
}
