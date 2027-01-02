/**
 * SQLite cannot drop a foreign key, so a volume whose `git_repository_links.connection_id` still
 * references `git_connections` (a table made before #1543) gets the table rebuilt: a configured
 * connection has no row there, so the key refused every link to one. The new table is the current
 * one from `DDL`, not a frozen copy. Internal: not part of the published DDL surface.
 */
import { DDL, tableColumns } from "./boot-ddl.ts";

const LINKS_TABLE = /CREATE TABLE IF NOT EXISTS git_repository_links \((?<body>[\s\S]*?)\n\);/u;
const LINKS_INDEXES = /^CREATE (?:UNIQUE )?INDEX IF NOT EXISTS git_repository_links_.*;$/gmu;

/** Whether a stored `CREATE TABLE` of `git_repository_links` still has the dropped key. */
export function hasGitConnectionKey(sql?: string): boolean {
  return sql?.includes("REFERENCES git_connections") ?? false;
}

/**
 * The statements that swap `git_repository_links` for the current table, in order. Run them after
 * `ensureColumns` (the old table then has every column of the current one) and in one transaction.
 */
export function gitLinksRebuildStatements(): string[] {
  const body = LINKS_TABLE.exec(DDL)?.groups?.["body"];
  const columns = (tableColumns(DDL).get("git_repository_links") ?? []).map(
    (column) => column.split(/\s+/u)[0],
  );
  if (body === undefined || columns.length === 0) {
    throw new Error("the git_repository_links table is missing from the DDL");
  }
  const list = columns.join(", ");
  return [
    "DROP TABLE IF EXISTS git_repository_links_new",
    `CREATE TABLE git_repository_links_new (${body}\n)`,
    `INSERT INTO git_repository_links_new (${list}) SELECT ${list} FROM git_repository_links`,
    "DROP TABLE git_repository_links",
    "ALTER TABLE git_repository_links_new RENAME TO git_repository_links",
    ...(DDL.match(LINKS_INDEXES) ?? []),
  ];
}

/** Run {@link gitLinksRebuildStatements} in one transaction through a synchronous `exec`. */
export function rebuildGitLinksSync(exec: (sql: string) => void): void {
  try {
    exec("BEGIN");
    for (const statement of gitLinksRebuildStatements()) {
      exec(statement);
    }
    exec("COMMIT");
  } catch (error) {
    try {
      exec("ROLLBACK");
    } catch {
      // The transaction has already ended; the real failure is rethrown below.
    }
    throw error;
  }
}
