/**
 * Reads the statements `drizzle-kit` generates for an empty database. It writes one column or
 * constraint per line, so a line-based reader is enough; anything it does not know is an error, never
 * a statement silently left out.
 */

/** A `CREATE TABLE`, with the foreign keys that Postgres and MySQL add in a later statement. */
export interface KitTable {
  name: string;
  /** SQL column name → type and column constraints. */
  columns: Map<string, string>;
  /** Columns of a table-level primary key. */
  primaryKey: string[];
  foreignKeys: KitForeignKey[];
  /** `sql` is `CHECK (…)`. */
  checks: { name: string; sql: string }[];
  indexes: KitIndex[];
}

export interface KitForeignKey {
  name: string;
  column: string;
  parent: string;
  parentColumn: string;
  /** ` ON DELETE …`, or empty. */
  actions: string;
}

export interface KitIndex {
  name: string;
  columns: string[];
  unique: boolean;
  /** ` WHERE …`, or empty. */
  where: string;
}

/** An opening or closing identifier quote, of any dialect. */
const QUOTE = '[`"]';
const CREATE_TABLE = new RegExp(
  `^CREATE TABLE ${QUOTE}(?<name>\\w+)${QUOTE} \\(\\n(?<body>[\\s\\S]*)\\n\\)$`,
  "u",
);
const CREATE_INDEX = new RegExp(
  `^CREATE (?<unique>UNIQUE )?INDEX ${QUOTE}(?<name>\\w+)${QUOTE} ON ${QUOTE}(?<table>\\w+)${QUOTE} \\((?<columns>[^()]*)\\)(?<where> WHERE .+)?$`,
  "u",
);
const ADD_FOREIGN_KEY = new RegExp(
  `^ALTER TABLE ${QUOTE}(?<table>\\w+)${QUOTE} ADD (?<item>CONSTRAINT .+ FOREIGN KEY .+)$`,
  "u",
);
const COLUMN = new RegExp(`^${QUOTE}(?<name>\\w+)${QUOTE} (?<rest>.+)$`, "u");
const CONSTRAINT = new RegExp(`^CONSTRAINT (?:${QUOTE}(?<name>\\w+)${QUOTE} )?(?<rest>.+)$`, "u");
const PRIMARY_KEY = /^PRIMARY KEY\s*\((?<columns>[^()]*)\)$/u;
const UNIQUE_INDEX = /^UNIQUE INDEX\s*\((?<columns>[^()]*)\)$/u;
const FOREIGN_KEY = new RegExp(
  `^FOREIGN KEY \\(${QUOTE}(?<column>\\w+)${QUOTE}\\) REFERENCES ${QUOTE}(?<parent>\\w+)${QUOTE}\\(${QUOTE}(?<key>\\w+)${QUOTE}\\)(?<actions>(?: ON DELETE (?:CASCADE|RESTRICT|SET NULL))?)$`,
  "u",
);
const CHECK = /^CHECK\s*(?<sql>\(.+\))$/u;
const IDENTIFIER = new RegExp(`^${QUOTE}(?<name>\\w+)${QUOTE}$`, "u");

type Groups = Record<string, string | undefined>;

function unknown(what: string): Error {
  return new Error(`drizzle-kit wrote a statement the DDL generator does not know: ${what}`);
}

/** `"a", "b"` as names. An expression or a sort order is refused, not dropped. */
function names(list: string | undefined): string[] {
  return (list ?? "").split(",").map((entry) => {
    const name = IDENTIFIER.exec(entry.trim())?.groups?.["name"];
    if (name === undefined) throw unknown(`column list (${list ?? ""})`);
    return name;
  });
}

/** How each kind of constraint is read: its pattern, and what its groups add to the table. */
const CONSTRAINTS: readonly [RegExp, (table: KitTable, name: string, groups: Groups) => void][] = [
  [
    FOREIGN_KEY,
    (table, name, { column = "", parent = "", key = "", actions = "" }) => {
      table.foreignKeys.push({ name, column, parent, parentColumn: key, actions });
    },
  ],
  [
    CHECK,
    (table, name, groups) => {
      table.checks.push({ name, sql: `CHECK ${groups["sql"] ?? ""}` });
    },
  ],
  [
    UNIQUE_INDEX,
    (table, name, groups) => {
      table.indexes.push({ name, columns: names(groups["columns"]), unique: true, where: "" });
    },
  ],
  [
    PRIMARY_KEY,
    (table, _name, groups) => {
      table.primaryKey = names(groups["columns"]);
    },
  ],
];

function addConstraint(table: KitTable, line: string): void {
  const constraint = CONSTRAINT.exec(line)?.groups;
  for (const [pattern, add] of CONSTRAINTS) {
    const groups = pattern.exec(constraint?.["rest"] ?? "")?.groups;
    if (groups) {
      add(table, constraint?.["name"] ?? "", groups);
      return;
    }
  }
  throw unknown(line);
}

function parseTable(name: string, body: string): KitTable {
  const table: KitTable = {
    name,
    columns: new Map(),
    primaryKey: [],
    foreignKeys: [],
    checks: [],
    indexes: [],
  };
  for (const line of body.split("\n").map((entry) => entry.trim().replace(/,$/u, ""))) {
    const column = COLUMN.exec(line)?.groups;
    if (column) {
      table.columns.set(column["name"] ?? "", column["rest"] ?? "");
    } else {
      addConstraint(table, line);
    }
  }
  return table;
}

function addIndex(table: KitTable, groups: Groups): void {
  table.indexes.push({
    name: groups["name"] ?? "",
    columns: names(groups["columns"]),
    unique: groups["unique"] !== undefined,
    where: groups["where"] ?? "",
  });
}

/** Apply an index or a foreign key to the table it names, which an earlier statement created. */
function addToTable(tables: ReadonlyMap<string, KitTable>, statement: string): void {
  const index = CREATE_INDEX.exec(statement)?.groups;
  const foreignKey = ADD_FOREIGN_KEY.exec(statement)?.groups;
  const table = tables.get((index ?? foreignKey)?.["table"] ?? "");
  if (table && index) {
    addIndex(table, index);
  } else if (table && foreignKey) {
    addConstraint(table, foreignKey["item"] ?? "");
  } else {
    throw unknown(statement);
  }
}

/** The tables of `drizzle-kit`'s statements, in order, each with its keys, checks and indexes. */
export function parseKitStatements(statements: readonly string[]): KitTable[] {
  const tables = new Map<string, KitTable>();
  for (const statement of statements.map((entry) => entry.trim().replace(/;$/u, ""))) {
    const created = CREATE_TABLE.exec(statement)?.groups;
    if (created) {
      const { name = "", body = "" } = created;
      tables.set(name, parseTable(name, body));
    } else {
      addToTable(tables, statement);
    }
  }
  return [...tables.values()];
}
