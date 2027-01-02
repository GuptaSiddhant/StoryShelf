/** Where a running instance keeps its data, when that is a SQLite file and a local directory. */
import type { ShelfOptions } from "@storyshelf/core/config";
import { isSqliteFileKind, openDatabaseFile } from "../../restore-marker.ts";

/** The two halves of an instance's data, as absolute paths. They may share a directory. */
export interface DataLocation {
  /** The SQLite database file. */
  database: string;
  /** The directory local storage keeps its objects in. */
  storage: string;
}

const GUIDE = "https://storyshelf.dev/guides/backup-restore/";

/** The instance keeps its data somewhere these commands do not reach. */
function unsupported(what: string): Error {
  return new Error(
    `this command covers a SQLite file with local storage, and this instance uses ${what}. Use the native tools of your database and storage instead: ${GUIDE}`,
  );
}

/**
 * The instance's database file and storage directory, asked of its own adapters, so they are right
 * wherever the configuration puts them. Throws one line naming the guide for any other adapter.
 */
export async function locateData(
  options: Pick<ShelfOptions, "database" | "storage">,
): Promise<DataLocation> {
  const { database, storage } = options;
  if (!isSqliteFileKind(database)) {
    throw unsupported(`the ${database.metadata.name} database`);
  }
  if (storage.localDirectory === undefined) throw unsupported(storage.metadata.name);
  const file = await openDatabaseFile(database);
  if (file === "") throw unsupported("a database in memory");
  return { database: file, storage: storage.localDirectory };
}
