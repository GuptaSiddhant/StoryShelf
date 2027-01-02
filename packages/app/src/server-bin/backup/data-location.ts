/** Where a running instance keeps its data, when that is a SQLite file and a local directory. */
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import type { ShelfOptions } from "@storyshelf/core/config";
import { sql } from "@storyshelf/core/orm";

/** The two halves of an instance's data, as absolute paths. They may share a directory. */
export interface DataLocation {
  /** The SQLite database file. */
  database: string;
  /** The directory local storage keeps its objects in. */
  storage: string;
}

/** Drivers that open a SQLite file on this host. Turso may be remote or a replica, so it is not one. */
const SQLITE_FILE_KINDS = new Set(["sqlite", "better-sqlite3", "bun-sqlite"]);

const GUIDE = "https://storyshelf.dev/guides/backup-restore/";

/** The instance keeps its data somewhere these commands do not reach. */
function unsupported(what: string): Error {
  return new Error(
    `this command covers a SQLite file with local storage, and this instance uses ${what}. Use the native tools of your database and storage instead: ${GUIDE}`,
  );
}

/** The file the adapter's own connection has open, as SQLite names it (`""` for a database in memory). */
async function openDatabaseFile(database: DatabaseAdapter): Promise<string> {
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

/**
 * The instance's database file and storage directory, asked of its own adapters, so they are right
 * wherever the configuration puts them. Throws one line naming the guide for any other adapter.
 */
export async function locateData(
  options: Pick<ShelfOptions, "database" | "storage">,
): Promise<DataLocation> {
  const { database, storage } = options;
  if (!SQLITE_FILE_KINDS.has(database.metadata.kind)) {
    throw unsupported(`the ${database.metadata.name} database`);
  }
  if (storage.localDirectory === undefined) throw unsupported(storage.metadata.name);
  const file = await openDatabaseFile(database);
  if (file === "") throw unsupported("a database in memory");
  return { database: file, storage: storage.localDirectory };
}
