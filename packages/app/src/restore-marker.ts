/**
 * The mark of a restore that is swapping data: one file beside the SQLite database, written before
 * the first rename and removed when the swap is complete or fully undone. While it is there, the
 * database and the storage may not belong together, so nothing that changes data runs.
 */
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { sql } from "@storyshelf/core/orm";
import { lstat, open, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { syncDirectory } from "./sync-directory.ts";

/** Drivers that open a SQLite file on this host. Turso may be remote or a replica, so it is not one. */
const SQLITE_FILE_KINDS = new Set(["sqlite", "better-sqlite3", "bun-sqlite"]);

const GUIDE = "https://storyshelf.dev/guides/backup-restore/#if-a-restore-is-killed";

/** Whether the adapter's database is a SQLite file, or one in memory. */
export function isSqliteFileKind(database: DatabaseAdapter): boolean {
  return SQLITE_FILE_KINDS.has(database.metadata.kind);
}

/** The file the adapter's own connection has open, as SQLite names it (`""` for a database in memory). */
export async function openDatabaseFile(database: DatabaseAdapter): Promise<string> {
  // Rows come back as objects or as value arrays (`seq, name, file`), depending on the driver.
  const rows = await database.all<{ name?: unknown; file?: unknown } | unknown[]>(
    sql.raw("PRAGMA database_list"),
  );
  const files = rows
    .map((row) => (Array.isArray(row) ? row.slice(1, 3) : [row.name, row.file]))
    .filter(([name]) => name === "main")
    .map(([, file]) => (typeof file === "string" ? file : ""));
  return files[0] ?? "";
}

/** The marker of the database in `file`; named after it, so two databases can share a directory. */
export function restoreMarker(file: string): string {
  return join(dirname(file), `.storyshelf-restoring-${basename(file)}`);
}

/**
 * Mark the database in `file`, on disk before this returns. False when an earlier restore's marker
 * is still there: it is not this run's to remove unless this run finishes the swap.
 */
export async function writeRestoreMarker(file: string): Promise<boolean> {
  const marker = restoreMarker(file);
  try {
    await using handle = await open(marker, "wx", 0o600);
    await handle.writeFile(
      "A StoryShelf restore is swapping this instance's data, or was killed while it did.\n",
    );
    await handle.sync();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    await rm(marker, { force: true });
    throw error;
  }
  await syncDirectory(dirname(marker));
  return true;
}

/** Remove the marker, on disk before this returns. */
export async function clearRestoreMarker(file: string): Promise<void> {
  const marker = restoreMarker(file);
  await rm(marker, { force: true });
  await syncDirectory(dirname(marker));
}

/** The marker, when it is there. One that cannot be looked at counts as there. */
async function presentMarker(file: string): Promise<string | undefined> {
  const marker = restoreMarker(file);
  try {
    await lstat(marker);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
  }
  return marker;
}

/** One line: what is wrong with the instance, and the two ways out. Undefined when nothing is. */
export async function halfRestore(database: DatabaseAdapter): Promise<string | undefined> {
  if (!isSqliteFileKind(database)) return undefined;
  const file = await openDatabaseFile(database);
  const marker = file === "" ? undefined : await presentMarker(file);
  return marker === undefined
    ? undefined
    : `A restore did not finish (${marker} exists). Finish it with "storyshelf-server restore --from <file> --force", or go back by hand: ${GUIDE}`;
}

/** Throw the one line of {@link halfRestore}. */
export async function refuseHalfRestore(database: DatabaseAdapter): Promise<void> {
  const line = await halfRestore(database);
  if (line !== undefined) throw new Error(line);
}
