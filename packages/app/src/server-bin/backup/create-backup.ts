/** Back up a live instance: snapshot, archive, then move the finished file into place. */
import { mkdtemp, open, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { writeArchive, type ArchiveTotals } from "./archive-writer.ts";
import type { DataLocation } from "./data-location.ts";
import {
  archivesInside,
  refuseExisting,
  refuseStorageDirectory,
  SHARED_DIRECTORIES,
  type Destination,
} from "./destination.ts";
import { snapshotDatabase } from "./snapshot.ts";
import { readStorageTop } from "./storage-tree.ts";

/** What to back up, and where to. */
export interface BackupRequest {
  location: DataLocation;
  destination: Destination;
  createdAt: string;
  /** The running release. */
  release: string;
  /** Stops the backup; nothing is left behind. */
  signal?: AbortSignal;
}

/** A finished backup. */
export interface BackupResult extends ArchiveTotals {
  path: string;
  /**
   * Top-level directories that were archived but belong to no project in the snapshot: a project
   * created since, or something that is not StoryShelf's.
   */
  unknown: string[];
  /** Top-level entries of the storage directory that are not storage and not StoryShelf's own. */
  leftOut: string[];
}

/** Entries StoryShelf itself puts at the top of a data directory, beside the stored objects. */
function isKnown(name: string, location: DataLocation, archives: string | undefined): boolean {
  const database = basename(location.database);
  return (
    name === archives ||
    name === "lost+found" ||
    name.startsWith(".storyshelf-") ||
    name.startsWith("storyshelf-backup-") ||
    ["", "-wal", "-shm", "-journal"].some((suffix) => name === `${database}${suffix}`)
  );
}

/** Flush a directory, so a rename in it survives a power cut. Not every platform can. */
async function syncDirectory(dir: string): Promise<void> {
  try {
    await using handle = await open(dir, "r");
    await handle.sync();
  } catch {
    // Windows cannot open a directory; the rename itself is still atomic.
  }
}

/** Give the finished archive its name; an archive that took the name meanwhile is left alone. */
async function publish(file: string, destination: Destination): Promise<string> {
  await refuseExisting(destination);
  const path = join(destination.dir, destination.name);
  await rename(file, path);
  await syncDirectory(destination.dir);
  return path;
}

/** The directories that are neither shared nor a project's. */
function unknownDirectories(directories: string[], projectIds: readonly string[]): string[] {
  const known = new Set([...SHARED_DIRECTORIES, ...projectIds]);
  return directories.filter((name) => !known.has(name));
}

/** Snapshot and archive into `work`, a private directory; returns the archive's path and contents. */
async function buildArchive(
  request: BackupRequest,
  work: string,
): Promise<Omit<BackupResult, "path"> & { file: string }> {
  const { location, destination, createdAt, release, signal } = request;
  const snapshot = join(work, "database.sqlite");
  const { schemaRelease, projectIds } = await snapshotDatabase(location.database, snapshot);
  const archives = await archivesInside(location.storage, destination.dir);
  refuseStorageDirectory(archives, projectIds);
  // Listed after the snapshot, so a project created meanwhile can only add files.
  const top = await readStorageTop(location.storage, archives === undefined ? [] : [archives]);
  const file = join(work, "archive.tar.gz");
  const totals = await writeArchive(file, {
    snapshot,
    storage: location.storage,
    directories: top.directories,
    facts: { createdAt, storyshelfVersion: release, schemaRelease },
    ...(signal === undefined ? {} : { signal }),
  });
  return {
    ...totals,
    file,
    unknown: unknownDirectories(top.directories, projectIds),
    leftOut: top.others.filter((name) => !isKnown(name, location, archives)),
  };
}

/**
 * Write one archive of a live instance. The database is copied first, then the stored objects, so
 * storage holds everything the copy names (`CONTENT_GRACE_MS` keeps shared objects long enough).
 * All work happens in a directory only its owner can read, beside the target, and the archive gets
 * its name only when it is complete and on disk.
 */
export async function createBackup(request: BackupRequest): Promise<BackupResult> {
  const { destination } = request;
  await refuseExisting(destination);
  const work = await mkdtemp(join(destination.dir, ".storyshelf-backup-"));
  try {
    const { file, ...result } = await buildArchive(request, work);
    return { ...result, path: await publish(file, destination) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
