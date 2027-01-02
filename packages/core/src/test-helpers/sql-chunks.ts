import { getTableColumns, type SQL, type Table } from "drizzle-orm";

/* eslint-disable require-await, no-unnecessary-type-assertion, no-unnecessary-type-parameters, non-nullable-type-assertion-style */

/** A drizzle SQL chunk inspected for matching and ordering. */
export interface SqlChunk {
  value?: unknown;
  name?: string;
  table?: unknown;
  brand?: unknown;
  queryChunks?: SqlChunk[];
}

/**
 * The text of a drizzle string chunk (Drizzle 1.0 holds a string, 0.45 an array of strings), or
 * undefined for any other chunk.
 */
function textOf(chunk: unknown): string | undefined {
  if (typeof chunk !== "object" || chunk === null || "brand" in chunk || !("value" in chunk)) {
    return undefined;
  }
  const { value } = chunk;
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((part) => typeof part === "string")) {
    return value.join("");
  }
  return undefined;
}

/** Test whether an in-memory row satisfies a drizzle where-clause. */
export function whereMatches(
  where: SQL,
  row: Record<string, unknown>,
  table: Table,
  lookup?: RowLookup,
): boolean {
  return chunksMatch(where.queryChunks as unknown as SqlChunk[], row, table, lookup);
}

/** Every ANDed predicate of `chunks` holds; an `or(...)` among them holds when any branch does. */
function chunksMatch(
  chunks: SqlChunk[],
  row: Record<string, unknown>,
  table: Table,
  lookup?: RowLookup,
): boolean {
  return conjuncts(chunks).every((predicate) => {
    const branches = disjuncts(predicate);
    return branches
      ? branches.some((branch) => chunksMatch(branch, row, table, lookup))
      : matchChunk(predicate, row, table, lookup);
  });
}

/** A text chunk without its parentheses and spaces, or undefined for any other chunk. */
function glueOf(chunk: SqlChunk): string | undefined {
  return textOf(chunk)?.replaceAll(/[()\s]/gu, "");
}

/**
 * Split a where-clause into the predicates it ANDs together. A node whose only text is parentheses
 * and `and` (`((a) and (b))`, `(a)`, a single `and(a)`) is glue around nested SQL; anything else is
 * one predicate.
 */
function conjuncts(chunks: SqlChunk[]): SqlChunk[][] {
  const nested = gluedBy(chunks, "and");
  return nested ? nested.flatMap((chunk) => conjuncts(chunk)) : [chunks];
}

/** The branches of an `(a) or (b)` node, or null for any other predicate. */
function disjuncts(chunks: SqlChunk[]): SqlChunk[][] | null {
  return gluedBy(chunks, "or");
}

/** The nested SQL of a node whose only text is parentheses and `word`, or null. */
function gluedBy(chunks: SqlChunk[], word: "and" | "or"): SqlChunk[][] | null {
  const nested = chunks.filter((chunk) => glueOf(chunk) === undefined);
  const glue = chunks.map((chunk) => glueOf(chunk)).filter((text) => text !== undefined);
  const isGlue =
    nested.length > 0 &&
    nested.every((chunk) => chunk.queryChunks !== undefined) &&
    glue.every((text) => text === "" || text === word);
  return isGlue ? nested.map((chunk) => chunk.queryChunks ?? []) : null;
}

/** Rows of the table named `name` in the fake store, for conditions that read another table. */
export type RowLookup = (name: string) => Record<string, unknown>[];

/**
 * `BuildReviewModel.newestVerdictIs`: `not exists (select 1 from build_reviews …)` or
 * `(select id … order by created_at desc, id desc limit 1) = ?`. Undefined when `text` is not one.
 */
function verdictFenceMatches(chunks: SqlChunk[], text: string, lookup?: RowLookup): boolean {
  // A value interpolated into `sql` stays raw in the chunk list (a column or SQL node is an object).
  const params = (chunks as unknown[]).filter(
    (chunk) => typeof chunk === "string" && textOf(chunk as unknown as SqlChunk) === undefined,
  );
  const reviews = (lookup?.("build_reviews") ?? []).filter((r) => r["buildId"] === params[0]);
  if (text.includes("not exists")) return reviews.length === 0;
  const newest = reviews.toSorted(
    (a, b) =>
      String(b["createdAt"]).localeCompare(String(a["createdAt"])) ||
      String(b["id"]).localeCompare(String(a["id"])),
  )[0];
  return newest !== undefined && newest["id"] === params[1];
}

/**
 * `SnapshotModel.latestEarlierOnBranch`: `build_id in (select id from builds where project_id = ?
 * and git_branch = ? and created_at < ? and status not in ('failed', 'cancelled'))`; the params are
 * the project, the branch and the instant, in that order.
 */
function earlierBuildMatches(
  chunks: SqlChunk[],
  row: Record<string, unknown>,
  lookup?: RowLookup,
): boolean {
  const params = (chunks as unknown[]).filter((chunk) => typeof chunk === "string") as string[];
  const [projectId, branch, before] = params;
  return (lookup?.("builds") ?? []).some(
    (build) =>
      build["id"] === row["buildId"] &&
      build["projectId"] === projectId &&
      build["gitBranch"] === branch &&
      String(build["createdAt"]) < String(before) &&
      build["status"] !== "failed" &&
      build["status"] !== "cancelled",
  );
}

/**
 * `JobHold.isMine`: `exists (select 1 from capture_jobs where id = ? and attempt = ? and status in
 * ('running', 'exhausting'))`; the params are the job id and the attempt, in that order.
 */
function jobHoldMatches(chunks: SqlChunk[], lookup?: RowLookup): boolean {
  const [jobId, attempt] = (chunks as unknown[]).filter(
    (chunk) => typeof chunk === "string" || typeof chunk === "number",
  );
  return (lookup?.("capture_jobs") ?? []).some(
    (job) =>
      job["id"] === jobId &&
      job["attempt"] === attempt &&
      (job["status"] === "running" || job["status"] === "exhausting"),
  );
}

/** The three conditions that read another table, told apart by the statuses they name. */
function subqueryMatches(
  chunks: SqlChunk[],
  row: Record<string, unknown>,
  text: string,
  lookup?: RowLookup,
): boolean {
  if (text.includes("'exhausting'")) return jobHoldMatches(chunks, lookup);
  if (text.includes("'failed'")) return earlierBuildMatches(chunks, row, lookup);
  return verdictFenceMatches(chunks, text, lookup);
}

function matchChunk(
  chunks: SqlChunk[],
  row: Record<string, unknown>,
  table: Table,
  lookup?: RowLookup,
): boolean {
  const text = chunks.map((c) => textOf(c) ?? "").join("");
  if (/\bselect\b/iu.test(text)) {
    return subqueryMatches(chunks, row, text, lookup);
  }
  if (/is not null/iu.test(text)) {
    return isNullMatches(chunks, row, table, true);
  }
  if (/is null/iu.test(text)) {
    return isNullMatches(chunks, row, table, false);
  }
  if (text.includes(" <> ")) {
    return !eqMatches(chunks, row, table);
  }
  if (text.includes(" like ")) {
    return likeMatches(chunks, row, table);
  }
  if (text.includes(" in ")) {
    return inArrayMatches(chunks, row, table);
  }
  if (text.includes(" >= ")) {
    const pair = columnPair(chunks, table, row);
    if (pair !== null) {
      return pair[0] >= pair[1];
    }
    return !ltMatches(chunks, row, table);
  }
  if (text.includes(" <= ")) {
    return lteMatches(chunks, row, table);
  }
  if (text.includes(" < ")) {
    return ltMatches(chunks, row, table);
  }
  if (text.includes(" > ")) {
    return !lteMatches(chunks, row, table);
  }
  return eqMatches(chunks, row, table);
}

/** The two numeric cells of a `column >= column` comparison, or null when it compares a value. */
function columnPair(
  chunks: SqlChunk[],
  table: Table,
  row: Record<string, unknown>,
): [number, number] | null {
  const cells = chunks
    .filter((chunk) => typeof chunk.name === "string" && chunk.table !== undefined)
    .map((chunk) => row[columnKey(table, chunk.name as string)]);
  const [left, right] = cells;
  return cells.length === 2 && typeof left === "number" && typeof right === "number"
    ? [left, right]
    : null;
}

/** Match `is null` / `is not null` predicates (no value argument). */
function isNullMatches(
  chunks: SqlChunk[],
  row: Record<string, unknown>,
  table: Table,
  negated: boolean,
): boolean {
  let columnName: string | undefined;
  for (const chunk of chunks) {
    if (typeof chunk.name === "string" && chunk.table !== undefined) {
      columnName = chunk.name;
    }
  }
  if (columnName === undefined) {
    return false;
  }
  const cell = row[columnKey(table, columnName)];
  const missing = cell === null || cell === undefined;
  return negated ? !missing : missing;
}

function eqMatches(chunks: SqlChunk[], row: Record<string, unknown>, table: Table): boolean {
  let columnName: string | undefined;
  let argument: unknown;
  for (const chunk of chunks) {
    if (typeof chunk.name === "string" && chunk.table !== undefined) {
      columnName = chunk.name;
    } else if ("brand" in chunk) {
      argument = chunk.value;
    }
  }
  if (columnName === undefined) {
    return false;
  }
  return row[columnKey(table, columnName)] === argument;
}

/** Match `column like 'pattern'`: `%` is any run of characters, `_` any one; everything else literal. */
function likeMatches(chunks: SqlChunk[], row: Record<string, unknown>, table: Table): boolean {
  let columnName: string | undefined;
  let pattern: unknown;
  for (const chunk of chunks as unknown[]) {
    if (typeof chunk === "string") {
      pattern = chunk;
    } else if (chunk !== null && typeof chunk === "object") {
      const node = chunk as SqlChunk;
      if (typeof node.name === "string" && node.table !== undefined) {
        columnName = node.name;
      } else if ("brand" in node) {
        pattern = node.value;
      }
    }
  }
  const cell = columnName === undefined ? undefined : row[columnKey(table, columnName)];
  if (typeof cell !== "string" || typeof pattern !== "string") {
    return false;
  }
  const source = pattern.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
  return new RegExp(`^${source.replaceAll("%", ".*").replaceAll("_", ".")}$`, "su").test(cell);
}

/* eslint-disable complexity, max-depth -- handles drizzle's varied chunk shapes */
function inArrayMatches(chunks: SqlChunk[], row: Record<string, unknown>, table: Table): boolean {
  let columnName: string | undefined;
  const values: unknown[] = [];
  const collect = (nodes: unknown[]): void => {
    for (const raw of nodes as SqlChunk[]) {
      const chunk = raw as SqlChunk & Record<string, unknown>;
      // Handle array-like chunk (inArray values stored as array of chunks)
      if (
        Array.isArray(chunk) ||
        (typeof chunk === "object" && Object.keys(chunk).every((k) => /^\d+$/u.test(k)))
      ) {
        collect(Object.values(chunk as unknown as Record<string, unknown>) as unknown[]);
        continue;
      }
      if (typeof chunk.name === "string" && chunk.table !== undefined) {
        columnName = chunk.name as string;
      }
      if ("brand" in chunk && (chunk as Record<string, unknown>)["value"] !== undefined) {
        const val = (chunk as Record<string, unknown>)["value"];
        if (Array.isArray(val)) {
          values.push(...(val as unknown[]));
        } else {
          values.push(val);
        }
      }
      if (chunk.queryChunks) {
        collect(chunk.queryChunks as unknown[]);
      }
      const val = (chunk as Record<string, unknown>)["value"];
      if (Array.isArray(val)) {
        for (const item of val as unknown[]) {
          if (
            item &&
            typeof item === "object" &&
            "queryChunks" in (item as Record<string, unknown>)
          ) {
            collect(
              ((item as Record<string, unknown>)["queryChunks"] as unknown[] | undefined) ?? [],
            );
          }
          if (item && typeof item === "object" && "value" in (item as Record<string, unknown>)) {
            const iv = (item as Record<string, unknown>)["value"];
            if (iv !== undefined) {
              values.push(iv);
            }
          }
          if (typeof item === "string") {
            values.push(item);
          }
        }
      }
    }
  };
  collect(chunks as unknown[]);
  if (columnName === undefined) {
    return false;
  }
  const key = columnKey(table, columnName);
  return values.includes(row[key]);
}
/* eslint-enable complexity, max-depth */

/** `column <= value`: the cell is present and not greater than the argument. */
function lteMatches(chunks: SqlChunk[], row: Record<string, unknown>, table: Table): boolean {
  if (ltMatches(chunks, row, table)) {
    return true;
  }
  return eqMatches(chunks, row, table);
}

function ltMatches(chunks: SqlChunk[], row: Record<string, unknown>, table: Table): boolean {
  let columnName: string | undefined;
  let argument: unknown;
  for (const chunk of chunks) {
    if (typeof chunk.name === "string" && chunk.table !== undefined) {
      columnName = chunk.name;
    } else if ("brand" in chunk) {
      argument = chunk.value;
    }
  }
  if (columnName === undefined) {
    return false;
  }
  const key = columnKey(table, columnName);
  const cell = row[key];
  if (typeof cell === "string" && typeof argument === "string") {
    return cell < argument;
  }
  if (typeof cell === "number" && typeof argument === "number") {
    return cell < argument;
  }
  return String(cell) < String(argument);
}

function compareCells(left: unknown, right: unknown): number {
  if (typeof left === "string" && typeof right === "string") {
    if (left === right) {
      return 0;
    }
    return left < right ? -1 : 1;
  }
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }
  const leftText = String(left);
  const rightText = String(right);
  if (leftText === rightText) {
    return 0;
  }
  return leftText < rightText ? -1 : 1;
}

/** Collect every raw string part of a drizzle SQL chunk tree. */
function sqlText(nodes: SqlChunk[]): string {
  return nodes
    .map((node) => {
      const own = textOf(node) ?? "";
      const nested = node.queryChunks ? sqlText(node.queryChunks as unknown as SqlChunk[]) : "";
      return own + nested;
    })
    .join("");
}

/** Find the ordered column reference in a drizzle order-by expression. */
function findOrderColumn(nodes: SqlChunk[]): string | undefined {
  for (const node of nodes) {
    if (typeof node.name === "string" && node.table !== undefined) {
      return node.name;
    }
    if (node.queryChunks) {
      const nested = findOrderColumn(node.queryChunks as unknown as SqlChunk[]);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
}

/** Sort rows per a drizzle order-by expression (single-column asc/desc). */
export function orderRows(
  rows: unknown[],
  orderBy: SQL,
  table: Table,
  lookup?: RowLookup,
): unknown[] {
  const chunks = orderBy.queryChunks as unknown as SqlChunk[];
  if (/\bselect\b/iu.test(sqlText(chunks))) {
    return orderByBuildCreation(rows, lookup);
  }
  const columnName = findOrderColumn(chunks);
  if (columnName === undefined) {
    return rows;
  }
  const key = columnKey(table, columnName);
  const descending = /desc/iu.test(sqlText(chunks));
  return rows.toSorted((left, right) => {
    const order = compareCells(
      (left as Record<string, unknown>)[key],
      (right as Record<string, unknown>)[key],
    );
    return descending ? -order : order;
  });
}

/** `order by (select created_at from builds where id = build_id) desc`: newest build first. */
function orderByBuildCreation(rows: unknown[], lookup?: RowLookup): unknown[] {
  const created = new Map((lookup?.("builds") ?? []).map((b) => [b["id"], String(b["createdAt"])]));
  const at = (row: unknown): string =>
    created.get((row as Record<string, unknown>)["buildId"]) ?? "";
  return rows.toSorted((left, right) => at(right).localeCompare(at(left)));
}

function columnKey(table: Table, dbName: string): string {
  for (const [property, column] of Object.entries(getTableColumns(table))) {
    if (column.name === dbName) {
      return property;
    }
  }
  return dbName;
}
/* eslint-enable require-await, no-unnecessary-type-assertion, no-unnecessary-type-parameters, non-nullable-type-assertion-style */
