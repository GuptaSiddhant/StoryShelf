/**
 * Writes parsed `drizzle-kit` tables as the DDL a boot can run on any StoryShelf database: every
 * table `IF NOT EXISTS`, and every key inside its table, so an existing table is left alone.
 */
import { MYSQL_RESERVED_WORDS } from "./mysql-reserved-words.ts";
import type { KitForeignKey, KitIndex, KitTable } from "./parse.ts";

export type Dialect = "sqlite" | "postgres" | "mysql";

const TYPE =
  /^(?<type>.+?)(?<constraints>(?: (?:NOT NULL|PRIMARY KEY|DEFAULT|CONSTRAINT|UNIQUE)\b.*)?)$/u;
const SQLITE_CONSTRAINT_NAME = / CONSTRAINT `\w+` UNIQUE\b/u;
const QUOTED_NAME = /(?<= CONSTRAINT )"(?<name>\w+)"/u;
const BOOLEAN_DEFAULT = / DEFAULT (?<value>true|false)\b/u;

/** Names are bare, as in the SQL the adapters write; only a word MySQL reserves keeps its quotes. */
function ident(name: string, dialect: Dialect): string {
  return dialect === "mysql" && MYSQL_RESERVED_WORDS.has(name.toLowerCase()) ? `\`${name}\`` : name;
}

const identList = (names: readonly string[], dialect: Dialect): string =>
  names.map((name) => ident(name, dialect)).join(", ");

const referencesOf = (key: KitForeignKey, dialect: Dialect): string =>
  `REFERENCES ${ident(key.parent, dialect)}(${ident(key.parentColumn, dialect)})${key.actions}`;

/** MySQL names a single-column `UNIQUE` after its column; every other unique is an index of its own. */
function isColumnUnique(index: KitIndex): boolean {
  return index.unique && index.columns.length === 1 && index.columns[0] === index.name;
}

/** SQLite stores a default as it is written, and MySQL's `ALTER`s write numbers, so both get `0` or `1`. */
const numericDefault = (constraints: string): string =>
  constraints.replace(BOOLEAN_DEFAULT, (_match, value: string) =>
    value === "true" ? " DEFAULT 1" : " DEFAULT 0",
  );

/**
 * SQLite adds a missing column to an older table from its line here (`ensureColumns`), so the foreign
 * key stays on the line. SQLite ignores the names of keys.
 */
function sqliteConstraints(constraints: string, key: KitForeignKey | undefined): string {
  const plain = numericDefault(constraints).replace(SQLITE_CONSTRAINT_NAME, " UNIQUE");
  return key === undefined ? plain : `${plain} ${referencesOf(key, "sqlite")}`;
}

/** Postgres implies `NOT NULL` for a primary-key column; the DDL says so. */
function postgresConstraints(table: KitTable, name: string, constraints: string): string {
  const notNull = table.primaryKey.includes(name) && !constraints.includes(" NOT NULL");
  return `${constraints.replace(QUOTED_NAME, "$<name>")}${notNull ? " NOT NULL" : ""}`;
}

/** `BOOLEAN` is an alias MySQL stores as `TINYINT(1)`, the spelling the additive migrations use. */
function mysqlColumn(table: KitTable, name: string, type: string, constraints: string): string {
  const unique = table.indexes.some((index) => isColumnUnique(index) && index.name === name);
  const stored = type === "BOOLEAN" ? "TINYINT(1)" : type;
  return `${ident(name, "mysql")} ${stored}${numericDefault(constraints)}${unique ? " UNIQUE" : ""}`;
}

function columnLine(table: KitTable, name: string, rest: string, dialect: Dialect): string {
  const { type = "", constraints = "" } = TYPE.exec(rest)?.groups ?? {};
  const start = `${ident(name, dialect)} ${type.toUpperCase()}`;
  if (dialect === "sqlite") {
    const key = table.foreignKeys.find((entry) => entry.column === name);
    return `${start}${sqliteConstraints(constraints, key)}`;
  }
  if (dialect === "postgres") {
    return `${start}${postgresConstraints(table, name, constraints)}`;
  }
  return mysqlColumn(table, name, type.toUpperCase(), constraints);
}

function primaryKeyLine(table: KitTable, dialect: Dialect): string[] {
  if (table.primaryKey.length === 0) return [];
  const name = dialect === "postgres" ? `CONSTRAINT ${table.name}_pkey ` : "";
  return [`${name}PRIMARY KEY (${identList(table.primaryKey, dialect)})`];
}

function foreignKeyLines(table: KitTable, dialect: Dialect): string[] {
  if (dialect === "sqlite") return [];
  return table.foreignKeys.map(
    (key) =>
      `CONSTRAINT ${key.name} FOREIGN KEY (${ident(key.column, dialect)}) ${referencesOf(key, dialect)}`,
  );
}

function createTable(table: KitTable, dialect: Dialect): string {
  const lines = [
    ...[...table.columns].map(([name, rest]) => columnLine(table, name, rest, dialect)),
    ...primaryKeyLine(table, dialect),
    ...table.checks.map((check) => `CONSTRAINT ${check.name} ${check.sql}`),
    ...foreignKeyLines(table, dialect),
  ];
  const name = ident(table.name, dialect);
  return `CREATE TABLE IF NOT EXISTS ${name} (\n${lines.map((line) => `  ${line}`).join(",\n")}\n);`;
}

function createIndex(table: KitTable, index: KitIndex, dialect: Dialect): string {
  const kind = index.unique ? "UNIQUE INDEX" : "INDEX";
  const guard = dialect === "mysql" ? "" : "IF NOT EXISTS ";
  const columns = identList(index.columns, dialect);
  return `CREATE ${kind} ${guard}${index.name} ON ${ident(table.name, dialect)} (${columns})${index.where};`;
}

/** The boot DDL of `tables`, each followed by its indexes, without the indexes named in `leaveOut`. */
export function renderBootDdl(
  tables: readonly KitTable[],
  dialect: Dialect,
  leaveOut: readonly string[] = [],
): string {
  const known = new Set(tables.flatMap((table) => table.indexes.map((index) => index.name)));
  const stale = leaveOut.filter((name) => !known.has(name));
  if (stale.length > 0) {
    throw new Error(`The ${dialect} DDL leaves out indexes no table declares: ${stale.join(", ")}`);
  }
  return tables
    .flatMap((table) => [
      createTable(table, dialect),
      ...table.indexes
        .filter((index) => !leaveOut.includes(index.name))
        .filter((index) => dialect !== "mysql" || !isColumnUnique(index))
        .map((index) => createIndex(table, index, dialect)),
    ])
    .join("\n");
}
