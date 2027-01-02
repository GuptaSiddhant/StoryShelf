import type { ShelfOptions } from "@storyshelf/core/config";
/** Real options for the bin's tests: SQLite and local storage in a data directory, admin token `test-admin-of-at-least-32-characters`. */
import { createLocalStorage } from "@storyshelf/core/storage/local";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { join } from "node:path";
import pino from "pino";

/** Fresh adapters over `dataDir`: the database file is `shelf.db` there, or `database` in it. */
export function fixtureOptions(dataDir: string, database = "shelf.db"): ShelfOptions {
  return {
    database: createSqliteDatabase(join(dataDir, database)),
    storage: createLocalStorage(dataDir),
    logger: pino({ level: "silent" }),
    config: { scratchDir: dataDir, adminToken: "test-admin-of-at-least-32-characters" },
  };
}
