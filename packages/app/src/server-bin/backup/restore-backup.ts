/** Restore an archive: check, unpack beside the old data, check again, then swap. */
import { decideMigration } from "@storyshelf/core/adapter/database";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { extractArchive, type Staging } from "./archive-extract.ts";
import type { DataLocation } from "./data-location.ts";
import { lockDatabase, type DatabaseLock } from "./database-lock.ts";
import { refuseFullDisk } from "./free-space.ts";
import { readArchiveManifest, type BackupManifest } from "./manifest.ts";
import { findOwnEntries, ownNames } from "./own-entries.ts";
import { checkSnapshot } from "./snapshot.ts";
import { printable } from "./storage-key.ts";
import { readStorageTop } from "./storage-tree.ts";
import { swapData, type SwapPlan } from "./swap.ts";

/** What to restore, and where. */
export interface RestoreRequest {
  /** The archive. */
  from: string;
  location: DataLocation;
  /** Replace an instance that has data. */
  force: boolean;
  /** The running release. */
  release: string;
  /** Stops the restore while it unpacks; the swap itself always finishes or is undone. */
  signal?: AbortSignal;
}

/** A finished restore. */
export interface RestoreResult {
  manifest: BackupManifest;
  /** The release that last migrated the restored database. */
  schemaRelease: string | null;
  /** Where the old data is. */
  replaced: string[];
}

/** Refuse a database this release cannot run (ADR 0053): an older one is migrated at the next boot. */
function refuseNewerSchema(release: string, schemaRelease: string | null): void {
  if (decideMigration(release, schemaRelease) === "refuse") {
    throw new Error(
      `The backup's database was migrated by release ${schemaRelease}, and this is release ${release}. Restore it with release ${schemaRelease} or newer`,
    );
  }
}

/** The manifest, when this release can restore the archive. */
async function acceptableManifest({ from, release }: RestoreRequest): Promise<BackupManifest> {
  const manifest = await readArchiveManifest(from);
  if (!manifest.complete) throw new Error(`${from} was never finished`);
  refuseNewerSchema(release, manifest.schemaRelease);
  return manifest;
}

/**
 * The storage directories of the target and of the staged data, checked against each other. `own` is
 * what the target has at the top that is not storage: it stays, and nothing may take its place.
 */
async function planDirectories(
  request: RestoreRequest,
  staged: string,
  own: readonly string[],
): Promise<{ oldDirectories: string[]; newDirectories: string[] }> {
  const { location } = request;
  const old = await readStorageTop(location.storage, own);
  const { directories } = await readStorageTop(staged);
  const clash = directories.find((name) => own.includes(name));
  if (clash !== undefined) {
    throw new Error(
      `The archive's stored directory ${printable(clash)} would replace something else there`,
    );
  }
  return { oldDirectories: old.directories, newDirectories: directories };
}

/** Throw when there is data to replace and nobody said to. */
async function refuseData(
  { location, force }: RestoreRequest,
  lock: DatabaseLock,
  own: readonly string[],
): Promise<void> {
  if (force) return;
  const top = await readStorageTop(location.storage, own);
  const found = [
    ...(lock.hasTables ? [location.database] : []),
    ...top.directories.map((name) => join(location.storage, name)),
  ];
  if (found.length > 0) {
    throw new Error(
      `There is data already: ${found.slice(0, 3).join(", ")}${found.length > 3 ? ", …" : ""}. Use --force to replace it; the old data is moved aside, not deleted`,
    );
  }
}

/** Swap the checked data in, under a name for the old data that no earlier restore used. */
async function swapIn(
  request: RestoreRequest,
  staged: DataLocation,
  lock: DatabaseLock,
  directories: Pick<SwapPlan, "oldDirectories" | "newDirectories">,
): Promise<string[]> {
  // Windows cannot replace a file that is open; elsewhere the lock outlives the rename.
  if (process.platform === "win32") lock.release();
  const stamp = new Date().toISOString().replaceAll(/[-:.]/gu, "");
  return await swapData({
    location: request.location,
    staged,
    ...directories,
    keepDatabase: lock.hasTables,
    asideName: `.storyshelf-replaced-${stamp}`,
  });
}

/** Unpack into `staged`, check the database, and swap. The database is locked throughout. */
async function unpackAndSwap(
  request: RestoreRequest,
  staged: DataLocation & Staging,
  lock: DatabaseLock,
): Promise<RestoreResult> {
  const { from, location, release, signal } = request;
  const own = ownNames(await findOwnEntries(location, dirname(await realpath(from))));
  await refuseData(request, lock, own);
  const manifest = await extractArchive(from, staged, signal);
  const schemaRelease = await checkSnapshot(staged.database);
  refuseNewerSchema(release, schemaRelease);
  const directories = await planDirectories(request, staged.storage, own);
  signal?.throwIfAborted();
  const replaced = await swapIn(request, staged, lock, directories);
  return { manifest, schemaRelease, replaced };
}

/** Run `fn` with a private directory beside each half of the data, and remove both afterwards. */
async function withStaging<T>(
  location: DataLocation,
  fn: (staged: DataLocation & Staging) => Promise<T>,
): Promise<T> {
  const dirs: string[] = [];
  try {
    for (const parent of [location.storage, dirname(location.database)]) {
      // oxlint-disable-next-line no-await-in-loop -- two; the first must be removed if the second fails
      dirs.push(await mkdtemp(join(parent, ".storyshelf-restore-")));
    }
    const [storage = "", database = ""] = dirs;
    return await fn({ storage, database: join(database, "database.sqlite") });
  } finally {
    for (const dir of dirs) {
      // oxlint-disable-next-line no-await-in-loop -- two at most
      await rm(dir, { recursive: true, force: true });
    }
  }
}

/**
 * Restore an archive over an instance that no process has open. The archive is unpacked and fully
 * checked beside the old data first; only then is the old data moved aside and the new data moved in.
 * A failure at any point leaves the old data in place.
 */
export async function restoreBackup(request: RestoreRequest): Promise<RestoreResult> {
  const manifest = await acceptableManifest(request);
  await mkdir(request.location.storage, { recursive: true });
  await refuseFullDisk(request.location, manifest);
  const lock = lockDatabase(request.location.database);
  try {
    return await withStaging(
      request.location,
      async (staged) => await unpackAndSwap(request, staged, lock),
    );
  } finally {
    lock.release();
  }
}
