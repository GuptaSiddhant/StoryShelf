import type { ShelfDefaultsRow } from "@storyshelf/core/schema";
import { getTableColumns, getTableName } from "drizzle-orm";
import { expect, expectTypeOf, it } from "vitest";
import { DDL } from "../boot-ddl.ts";
import { schema } from "./index.ts";
import { shelfDefaults } from "./shelf-defaults.ts";

it("types shelf_defaults rows exactly as core's ShelfDefaultsRow", () => {
  expectTypeOf<ShelfDefaultsRow>().toEqualTypeOf<typeof shelfDefaults.$inferSelect>();
  expect(schema.shelfDefaults).toBe(shelfDefaults);
  expect(getTableName(shelfDefaults)).toBe("shelf_defaults");
});

it("creates shelf_defaults in the DDL, column for column", () => {
  const table = /CREATE TABLE IF NOT EXISTS shelf_defaults \((?<body>[^;]*)\);/u.exec(DDL)
    ?.groups?.["body"];
  expect(table).toBeDefined();
  for (const column of Object.values(getTableColumns(shelfDefaults))) {
    expect(table, column.name).toMatch(new RegExp(`^\\s*${column.name} `, "mu"));
  }
});
