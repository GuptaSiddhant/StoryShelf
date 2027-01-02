/**
 * Boot runs the DDL before the additive `ALTER`s (ADR 0041 task 4), so an index in the DDL may only
 * use columns that every database it meets already has. The databases checked here are the oldest
 * schema the upgrade tests start from (`pre-449.sql`) and any older one an `ALTER` still serves.
 */
import { ddlShape, type ShapeDialect } from "@storyshelf/core/test-helpers";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DDL as MYSQL_DDL } from "../mysql/boot-ddl.ts";
import { DDL as POSTGRES_DDL } from "../postgres/boot-ddl.ts";
import { DDL as SQLITE_DDL } from "../sqlite/boot-ddl.ts";
import type { Dialect } from "./render.ts";

const SRC = join(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(SRC, path), "utf8");

/** `table.column` of each column the dialect's `migrate.ts` adds. SQLite derives its `ALTER`s from the DDL. */
function addedColumns(dialect: Dialect): Set<string> {
  const pattern =
    dialect === "mysql"
      ? /table: "(?<table>\w+)",\s+column: "(?<column>\w+)"/gu
      : /ALTER TABLE (?<table>\w+) ADD COLUMN IF NOT EXISTS (?<column>\w+)/gu;
  const source = dialect === "sqlite" ? "" : read(`${dialect}/migrate.ts`);
  return new Set(
    [...source.matchAll(pattern)].map(
      ({ groups }) => `${groups?.["table"] ?? ""}.${groups?.["column"] ?? ""}`,
    ),
  );
}

/** Each index of `ddl` on a column an older database may lack, as `index (table.column)`. */
function unsafeIndexes(ddl: string, dialect: Dialect, shapeDialect: ShapeDialect): string[] {
  const shape = ddlShape(ddl, shapeDialect);
  const old = ddlShape(read(`${dialect}/test-fixtures/pre-449.sql`), shapeDialect);
  const added = addedColumns(dialect);
  const uniques = [...shape.tables].flatMap(([table, { uniques: keys }]) =>
    keys.map((key) => ({ ...key, table })),
  );
  return [...shape.indexes.values(), ...uniques].flatMap(({ name, table, columns }) =>
    columns
      .filter(
        (column) =>
          old.tables.get(table)?.columns.has(column) === false || added.has(`${table}.${column}`),
      )
      .map((column) => `${name} (${table}.${column})`),
  );
}

describe("the boot DDL before the additive ALTERs", () => {
  it.each([
    ["sqlite", "sqlite", SQLITE_DDL],
    ["postgres", "pg", POSTGRES_DDL],
    ["mysql", "mysql", MYSQL_DDL],
  ] as const)("%s indexes only columns every older database has", (dialect, shape, ddl) => {
    expect(unsafeIndexes(ddl, dialect, shape)).toEqual([]);
  });

  it("names an index on a column that an ALTER adds", () => {
    const index = "CREATE INDEX zz_idx ON builds (project_id, manifest_sha256);";
    expect(unsafeIndexes(`${MYSQL_DDL}${index}`, "mysql", "mysql")).toEqual([
      "zz_idx (builds.manifest_sha256)",
    ]);
  });

  it("names an index on a column newer than the oldest upgrade fixture", () => {
    const index = "CREATE INDEX IF NOT EXISTS zz_idx ON builds (review_cycle);";
    expect(unsafeIndexes(`${SQLITE_DDL}${index}`, "sqlite", "sqlite")).toEqual([
      "zz_idx (builds.review_cycle)",
    ]);
  });
});
