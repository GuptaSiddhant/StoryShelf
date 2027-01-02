import type { InferInsertModel, InferSelectModel } from "drizzle-orm";
import { getTableName } from "drizzle-orm";
import type { SQL, Table } from "drizzle-orm";
import type { DatabaseAdapter, ListOptions, TxStore } from "../adapters/database.ts";
import { clampListLimit, listSelection } from "../adapters/database.ts";
import type { NeutralTable } from "../db/define-table.ts";
import { NEUTRAL_TABLES } from "../db/tables/index.ts";
import { fakeSchema } from "./fake-tables.ts";
import { orderRows, whereMatches } from "./sql-chunks.ts";

function withoutUndefined(values: unknown): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values as Record<string, unknown>).filter((pair) => pair[1] !== undefined),
  );
}

function compareIds(left: unknown, right: unknown): number {
  const a = String((left as { id?: unknown }).id);
  const b = String((right as { id?: unknown }).id);
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** What a database writes into a column an insert leaves out: its default, else null. */
function columnDefaults(table: NeutralTable): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(table.columns)
      .filter(([, column]) => column.spec.defaultValue !== undefined || !column.spec.notNull)
      .map(([key, column]) => [key, column.spec.defaultValue ?? null]),
  );
}

/** Column defaults real databases apply on insert, by SQL table name (the fake has no DDL). */
const INSERT_DEFAULTS: Record<string, Record<string, unknown>> = Object.fromEntries(
  NEUTRAL_TABLES.map((table) => [table.name, columnDefaults(table)]),
);

/** Unique indexes the fake enforces on insert (a null value never collides, as in SQL). */
const UNIQUE_INDEXES: Record<string, readonly (readonly string[])[]> = {
  capture_jobs: [["activeKey"]],
  snapshots: [["buildId", "storyId", "viewportName", "browser"]],
};

/** Whether `a` and `b` hold the same non-null value in every one of `columns`. */
function collides(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  columns: readonly string[],
): boolean {
  return columns.every(
    (column) => a[column] !== undefined && a[column] !== null && a[column] === b[column],
  );
}

// The in-memory fake back-fills Drizzle's inferred row types from raw maps
// Without a driver, so the casts and await-free `async` methods are unavoidable.
/* eslint-disable require-await, no-unnecessary-type-assertion, no-unnecessary-type-parameters, non-nullable-type-assertion-style */
/** Create an in-memory database adapter for capture pipeline tests. */
/** A copy of `row` holding only `keys`, as a projected list returns it. */
function pickKeys(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, row[key]]));
}

export function makeDatabase(): { db: DatabaseAdapter } {
  const store = new Map<Table, Map<string, unknown>>();

  const rowsOf = (table: Table): Map<string, unknown> => {
    let rowMap = store.get(table);
    if (!rowMap) {
      rowMap = new Map();
      store.set(table, rowMap);
    }
    return rowMap;
  };

  const insertRow = async <T extends Table>(
    table: T,
    values: InferInsertModel<T>,
  ): Promise<InferSelectModel<T>> => {
    const row = { ...INSERT_DEFAULTS[getTableName(table)], ...withoutUndefined(values) };
    const key = (row["id"] ?? row["hash"]) as string;
    if (rowsOf(table).has(key)) {
      throw new Error(`UNIQUE constraint failed: duplicate key ${key}`);
    }
    for (const columns of UNIQUE_INDEXES[getTableName(table)] ?? []) {
      const taken = [...rowsOf(table).values()].some((other) =>
        collides(row, other as Record<string, unknown>, columns),
      );
      if (taken) {
        throw new Error(`UNIQUE constraint failed: duplicate ${columns.join(", ")}`);
      }
    }
    rowsOf(table).set(key, row);
    return row as InferSelectModel<T>;
  };

  const updateRow = async <T extends Table>(
    table: T,
    id: string,
    values: Partial<InferInsertModel<T>>,
  ): Promise<InferSelectModel<T>> => {
    const current = rowsOf(table).get(id) as Record<string, unknown> | undefined;
    if (current === undefined) {
      throw new Error("row not found");
    }
    const merged = withoutUndefined({ ...current, ...values });
    rowsOf(table).set(id, merged);
    return merged as InferSelectModel<T>;
  };

  const getRow = async <T extends Table>(
    table: T,
    id: string,
  ): Promise<InferSelectModel<T> | null> => {
    const found = rowsOf(table).get(id);
    if (found === undefined) {
      return null;
    }
    return found as InferSelectModel<T>;
  };

  const listRows = async <T extends Table>(
    table: T,
    opts: ListOptions = {},
  ): Promise<InferSelectModel<T>[]> => {
    let current = [...rowsOf(table).values()];
    if (opts.where) {
      const { where } = opts;
      current = current.filter((row) =>
        whereMatches(where, row as Record<string, unknown>, table, lookup),
      );
    }
    // Real adapters order by `id` last; the sort is stable, so sorting by id first does the same.
    current = current.toSorted(compareIds);
    if (opts.orderBy) {
      current = orderRows(current, opts.orderBy, table, lookup);
    }
    const start = opts.offset ?? 0;
    if (opts.limit !== undefined) {
      current = current.slice(start, start + (clampListLimit(opts.limit) ?? 0));
    } else if (start > 0) {
      current = current.slice(start);
    }
    if (opts.columns) {
      const keep = Object.keys(listSelection(table, opts.columns) ?? {});
      current = current.map((row) =>
        pickKeys(row as Record<string, unknown>, keep),
      ) as typeof current;
    }
    return current as InferSelectModel<T>[];
  };

  const countRows = async (table: Table, where?: SQL): Promise<number> => {
    const matching = await listRows(table, where ? { where } : {});
    return matching.length;
  };

  const transactRows = async <R>(fn: (tx: TxStore) => Promise<R>): Promise<R> => {
    const snapshot = new Map<Table, Map<string, unknown>>();
    for (const [table, rows] of store) {
      snapshot.set(
        table,
        new Map([...rows].map(([id, row]) => [id, { ...(row as Record<string, unknown>) }])),
      );
    }
    const tx: TxStore = {
      insert: insertRow,
      update: updateRow,
      get: getRow,
      remove: async (table, id) => {
        rowsOf(table).delete(id);
      },
      list: listRows,
      count: countRows,
    };
    try {
      return await fn(tx);
    } catch (error) {
      store.clear();
      for (const [table, rows] of snapshot) {
        store.set(table, rows);
      }
      throw error;
    }
  };

  /** Rows of the table called `name`, for conditions that read another table. */
  const lookup = (name: string): Record<string, unknown>[] => {
    const found = [...store].find(([table]) => getTableName(table) === name);
    return found ? ([...found[1].values()] as Record<string, unknown>[]) : [];
  };

  const db: DatabaseAdapter = {
    metadata: { name: "Fake Database", version: "0.0.0", kind: "memory", category: "database" },
    tables: fakeSchema,
    insert: insertRow,
    update: updateRow,
    updateWhere: async (table, id, values, where) => {
      const current = rowsOf(table).get(id) as Record<string, unknown> | undefined;
      if (!current) return null;
      if (whereMatches(where, current, table, lookup)) return await updateRow(table, id, values);
      return current as never;
    },
    get: getRow,
    remove: async (table, id) => {
      rowsOf(table).delete(id);
    },
    list: listRows,
    count: countRows,
    transact: transactRows,
    all: async (_query: SQL) => {
      const results: Record<string, unknown>[] = [];
      for (const rows of store.values()) {
        for (const row of rows.values()) {
          results.push(row as Record<string, unknown>);
        }
      }
      return results as never[];
    },
  };
  return { db };
}
/* eslint-enable require-await, no-unnecessary-type-assertion, no-unnecessary-type-parameters, non-nullable-type-assertion-style */
