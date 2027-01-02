/** A consistent copy of a live SQLite database. */
import { sqlSchemaLevelStore } from "@storyshelf/core/adapter/database";
import { DatabaseSync } from "node:sqlite";

/** How long to wait for a lock the server holds for a moment. */
const BUSY_MS = 10_000;

/** What the database says about itself. */
export interface DatabaseFacts {
  /** The release that last migrated it; `null` when it recorded none. */
  schemaRelease: string | null;
  projectIds: string[];
}

/** Run `fn` on a read-only connection to `file`. */
async function reading<T>(file: string, fn: (db: DatabaseSync) => Promise<T> | T): Promise<T> {
  const db = new DatabaseSync(file, { readOnly: true, timeout: BUSY_MS });
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}

/** Whether StoryShelf's tables exist: false for a file that was only just created. */
function isMigrated(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT count(*) AS found FROM sqlite_master WHERE type = 'table' AND name = 'builds'")
    .get();
  return Number(row?.["found"]) > 0;
}

/**
 * Copy the database at `source` into `target` (absent, or an empty file whose mode is kept) with
 * `VACUUM INTO`: one read transaction, so the copy is one point in time while the server goes on
 * writing. Refuses a database without tables: a wrong path opens as an empty database, and its
 * backup would look fine.
 */
export async function snapshotDatabase(source: string, target: string): Promise<DatabaseFacts> {
  await reading(source, (db) => {
    if (!isMigrated(db)) {
      throw new Error(
        `${source} has no StoryShelf tables, so there is nothing to back up. Check the data directory in the configuration`,
      );
    }
    db.prepare("VACUUM INTO ?").run(target);
  });
  return await reading(target, async (db) => ({
    schemaRelease: await sqlSchemaLevelStore(
      async (statement) => await Promise.resolve(db.prepare(statement).all()),
      "sqlite",
    ).read(),
    projectIds: db
      .prepare("SELECT id FROM projects")
      .all()
      .map((row) => String(row["id"])),
  }));
}
