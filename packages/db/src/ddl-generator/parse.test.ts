import { describe, expect, it } from "vitest";
import { parseKitStatements } from "./parse.ts";

const TABLE = 'CREATE TABLE "kids" (\n\t"id" text PRIMARY KEY,\n\t"parent_id" text NOT NULL\n);\n';

describe("parseKitStatements", () => {
  it("collects a table's columns, keys, checks and indexes from separate statements", () => {
    const [table, ...others] = parseKitStatements([
      'CREATE TABLE "kids" (\n\t"a" text,\n\t"b" text,\n\tCONSTRAINT "kids_pkey" PRIMARY KEY("a","b"),\n\tCONSTRAINT "kids_a_check" CHECK (a IN (\'x\', \'y\'))\n);\n',
      'CREATE INDEX "kids_b_idx" ON "kids" ("b") WHERE b IS NOT NULL;',
      'ALTER TABLE "kids" ADD CONSTRAINT "kids_b_fkey" FOREIGN KEY ("b") REFERENCES "parents"("id") ON DELETE CASCADE;',
    ]);
    expect(others).toEqual([]);
    expect(table).toEqual({
      name: "kids",
      columns: new Map([
        ["a", "text"],
        ["b", "text"],
      ]),
      primaryKey: ["a", "b"],
      foreignKeys: [
        {
          name: "kids_b_fkey",
          column: "b",
          parent: "parents",
          parentColumn: "id",
          actions: " ON DELETE CASCADE",
        },
      ],
      checks: [{ name: "kids_a_check", sql: "CHECK (a IN ('x', 'y'))" }],
      indexes: [
        { name: "kids_b_idx", columns: ["b"], unique: false, where: " WHERE b IS NOT NULL" },
      ],
    });
  });

  it("reads MySQL's unique index inside the table", () => {
    const [table] = parseKitStatements([
      "CREATE TABLE `kids` (\n\t`a` varchar(64) NOT NULL,\n\tCONSTRAINT `kids_a_idx` UNIQUE INDEX(`a`)\n);\n",
    ]);
    expect(table?.indexes).toEqual([
      { name: "kids_a_idx", columns: ["a"], unique: true, where: "" },
    ]);
  });

  it.each([
    ["another statement", "CREATE TYPE \"mood\" AS ENUM ('a');"],
    ["an index of an unknown table", 'CREATE INDEX "x_idx" ON "nowhere" ("a");'],
    ["an index on an expression", 'CREATE INDEX "x_idx" ON "kids" ("parent_id" DESC);'],
    [
      "a foreign key over two columns",
      'ALTER TABLE "kids" ADD CONSTRAINT "x" FOREIGN KEY ("id","parent_id") REFERENCES "p"("a","b");',
    ],
    [
      "a foreign key with ON UPDATE",
      'ALTER TABLE "kids" ADD CONSTRAINT "x" FOREIGN KEY ("id") REFERENCES "p"("a") ON UPDATE CASCADE;',
    ],
  ])("refuses %s", (_what, statement) => {
    expect(() => parseKitStatements([TABLE, statement])).toThrow(/does not know/u);
  });
});
