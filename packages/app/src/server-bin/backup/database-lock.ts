/**
 * Prove that no other process has a SQLite database open, and keep it that way.
 *
 * Every StoryShelf server opens its database in WAL mode, and a WAL connection holds a shared lock on
 * the file for as long as it is open, idle or not. Leaving WAL mode needs the file exclusively, so
 * SQLite answers "busy" while another connection exists. The lock belongs to the process: a killed
 * server leaves none behind. Locks do not reach other hosts, nor most network file systems.
 */
import { DatabaseSync } from "node:sqlite";

/** An exclusive hold on a database file. */
export interface DatabaseLock {
  /** Whether the database has any table. */
  hasTables: boolean;
  /** Let go; safe to call twice. */
  release: () => void;
}

/** Long enough for a passing reader, such as a backup that is just closing. */
const WAIT_MS = 2000;
const SQLITE_BUSY = 5;

/** The advice for a database that SQLite cannot read: this command cannot tell who uses it. */
export const DAMAGED_HINT =
  "If the database file is damaged, stop the server, move the file and its -wal and -shm files away yourself, and restore again with --force.";

function journalMode(db: DatabaseSync, change = ""): unknown {
  return db.prepare(`PRAGMA journal_mode${change}`).get()?.["journal_mode"];
}

/** Take the file out of WAL mode, which folds the log into it, and lock it. */
function lockExclusively(db: DatabaseSync, file: string): void {
  if (journalMode(db) !== "wal") {
    throw new Error(
      `${file} is not in WAL mode, so there is no way to tell whether a server has it open. Move it away yourself and restore again`,
    );
  }
  if (journalMode(db, " = DELETE") !== "delete") throw inUse(file);
  db.exec("BEGIN EXCLUSIVE");
}

function inUse(file: string): Error {
  return new Error(`Another process has ${file} open. Stop the server and restore again`);
}

function isBusy(error: unknown): boolean {
  const code = (error as { errcode?: unknown } | null)?.errcode;
  // oxlint-disable-next-line no-bitwise -- SQLite keeps the primary code in the low byte
  return typeof code === "number" && (code & 0xff) === SQLITE_BUSY;
}

/**
 * Lock `file` for this process until `release`. Throws when another process has it open, or when
 * that cannot be known. While it is held, a server that starts fails to open its database.
 */
export function lockDatabase(file: string): DatabaseLock {
  const db = new DatabaseSync(file, { timeout: WAIT_MS });
  const release = (): void => {
    if (db.isOpen) db.close();
  };
  try {
    lockExclusively(db, file);
    const row = db.prepare("SELECT count(*) AS found FROM sqlite_master").get();
    return { hasTables: Number(row?.["found"]) > 0, release };
  } catch (error) {
    release();
    throw isBusy(error) ? inUse(file) : error;
  }
}
