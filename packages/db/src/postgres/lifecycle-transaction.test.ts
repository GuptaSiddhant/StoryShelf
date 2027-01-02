/** The pure helpers of the lifecycle transaction: result shapes and bound values. */
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { instant, jsonText, rowsOf, textArray, textRows } from "./lifecycle-transaction.ts";

const dialect = new PgDialect();

describe("rowsOf", () => {
  it("reads postgres.js results, which are the rows themselves", () => {
    expect(rowsOf([{ id: "a" }, { id: "b" }])).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("reads PGlite results, which carry the rows", () => {
    expect(rowsOf({ rows: [{ id: "a" }], fields: [] })).toEqual([{ id: "a" }]);
  });

  it("reads a result without rows as none", () => {
    const result: { rows?: never[] } = {};
    expect(rowsOf(result)).toEqual([]);
    expect(rowsOf(result.rows)).toEqual([]);
  });
});

describe("bound lists", () => {
  it("binds a set of any size as one JSON parameter", () => {
    const hashes = Array.from({ length: 70_000 }, (_, index) => `h${index}`);
    const query = dialect.sqlToQuery(textRows(hashes));
    expect(query.sql).toBe("jsonb_array_elements_text($1::text::jsonb)");
    expect(query.params).toHaveLength(1);
    expect(JSON.parse(String(query.params[0]))).toEqual(hashes);
  });

  it("binds a set as one array built once, whatever its size", () => {
    const hashes = Array.from({ length: 70_000 }, (_, index) => `h${index}`);
    const query = dialect.sqlToQuery(textArray(hashes));
    expect(query.sql).toBe("ARRAY(SELECT jsonb_array_elements_text($1::text::jsonb))");
    expect(query.params).toHaveLength(1);
    expect(JSON.parse(String(query.params[0]))).toEqual(hashes);
  });

  it("binds encoded JSON as text for the server to cast, so no driver encodes it again", () => {
    expect(dialect.sqlToQuery(jsonText('[{"hash":"a"}]'))).toMatchObject({
      sql: "$1::text::jsonb",
      params: ['[{"hash":"a"}]'],
    });
  });

  it("binds an instant as a timestamptz", () => {
    expect(dialect.sqlToQuery(instant("2026-01-01T00:00:00.000Z"))).toMatchObject({
      sql: "$1::timestamptz",
      params: ["2026-01-01T00:00:00.000Z"],
    });
  });
});
