import { and, asc, getTableColumns, gt } from "drizzle-orm";
import type { Column, SQL, Table } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { col } from "./columns.ts";

/** Rows one page of a bounded list reads; the unit the retention sweep's memory is sized by. */
export const LIST_PAGE_SIZE = 500;

/** What {@link listPages} reads: the rows to match and the columns to bring back. */
export interface ListPagesQuery {
  where?: SQL | undefined;
  /** Column keys to read (`id` is always read). Omit only for a caller that needs the whole row. */
  columns?: readonly string[] | undefined;
  /** Rows per page; defaults to {@link LIST_PAGE_SIZE}. */
  pageSize?: number;
}

/**
 * The subset of `wanted` the table has: a column an adapter's table may lack (`retentionState` on a
 * custom table) is left out of the projection instead of failing the list.
 */
export function presentColumns(table: Table, wanted: readonly string[]): string[] {
  const all = getTableColumns(table);
  return wanted.filter((key) => key in all);
}

/**
 * Walk a table one page at a time: ordered by `id`, each page starting after the last id of the
 * previous one (a keyset cursor, so rows removed while the walk runs shift nothing). At most one
 * page is held at a time, and only the named columns are read, so a wide text or JSON column never
 * piles up. Use it wherever a scheduled pass would otherwise `list` a whole table (#1636).
 */
export async function* listPages<Row extends { id: string }>(
  db: DatabaseAdapter,
  table: Table,
  query: ListPagesQuery = {},
): AsyncGenerator<Row[]> {
  const pageSize = query.pageSize ?? LIST_PAGE_SIZE;
  const id = col(table, "id");
  let after: string | undefined;
  for (;;) {
    const where = pageWhere(query.where, id, after);
    // oxlint-disable-next-line no-await-in-loop -- the next page starts after the last id of this one
    const rows = (await db.list(table, {
      ...(where === undefined ? {} : { where }),
      orderBy: asc(id),
      limit: pageSize,
      ...(query.columns === undefined ? {} : { columns: query.columns }),
    })) as unknown as Row[];
    if (rows.length > 0) yield rows;
    const last = rows.at(-1);
    if (last === undefined || rows.length < pageSize) return;
    after = last.id;
  }
}

/** Every row of the walk, flattened: for a caller whose rows are narrow (a projection) and few. */
export async function listAllPaged<Row extends { id: string }>(
  db: DatabaseAdapter,
  table: Table,
  query: ListPagesQuery = {},
): Promise<Row[]> {
  const all: Row[] = [];
  for await (const page of listPages<Row>(db, table, query)) all.push(...page);
  return all;
}

/** The caller's filter, narrowed to the rows after the cursor. */
function pageWhere(where: SQL | undefined, id: Column, after: string | undefined): SQL | undefined {
  if (after === undefined) return where;
  return where ? and(where, gt(id, after)) : gt(id, after);
}
