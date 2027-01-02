import { describe, expect, it } from "vitest";
import type { KitTable } from "./parse.ts";
import { renderBootDdl } from "./render.ts";

const table = (over: Partial<KitTable>): KitTable => ({
  name: "kids",
  columns: new Map([["id", "text PRIMARY KEY"]]),
  primaryKey: [],
  foreignKeys: [],
  checks: [],
  indexes: [],
  ...over,
});
const FOREIGN_KEY = {
  name: "kids_parent_id_fkey",
  column: "parent_id",
  parent: "parents",
  parentColumn: "id",
  actions: " ON DELETE CASCADE",
};

describe("renderBootDdl", () => {
  it("keeps a SQLite foreign key on its column, and writes a boolean default as a number", () => {
    const columns = new Map([
      ["parent_id", "text"],
      ["slug", "text NOT NULL CONSTRAINT `kids_slug_unique` UNIQUE"],
      ["open", "integer DEFAULT true NOT NULL"],
    ]);
    expect(renderBootDdl([table({ columns, foreignKeys: [FOREIGN_KEY] })], "sqlite")).toBe(
      `CREATE TABLE IF NOT EXISTS kids (
  parent_id TEXT REFERENCES parents(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  open INTEGER DEFAULT 1 NOT NULL
);`,
    );
  });

  it("names every Postgres key and says NOT NULL on a primary-key column", () => {
    const columns = new Map([
      ["parent_id", "text"],
      ["slug", 'text NOT NULL CONSTRAINT "kids_slug_key" UNIQUE'],
      ["open", "boolean DEFAULT true NOT NULL"],
    ]);
    const kids = table({ columns, primaryKey: ["parent_id", "slug"], foreignKeys: [FOREIGN_KEY] });
    expect(renderBootDdl([kids], "postgres")).toBe(
      `CREATE TABLE IF NOT EXISTS kids (
  parent_id TEXT NOT NULL,
  slug TEXT NOT NULL CONSTRAINT kids_slug_key UNIQUE,
  open BOOLEAN DEFAULT true NOT NULL,
  CONSTRAINT kids_pkey PRIMARY KEY (parent_id, slug),
  CONSTRAINT kids_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES parents(id) ON DELETE CASCADE
);`,
    );
  });

  it("quotes only MySQL's reserved words, and lifts a named unique index out of the table", () => {
    const columns = new Map([
      ["key", "varchar(64) NOT NULL"],
      ["slug", "varchar(64) NOT NULL"],
      ["open", "boolean NOT NULL DEFAULT false"],
    ]);
    const indexes = [
      { name: "slug", columns: ["slug"], unique: true, where: "" },
      { name: "kids_key_idx", columns: ["key", "slug"], unique: true, where: "" },
    ];
    expect(renderBootDdl([table({ columns, indexes })], "mysql")).toBe(
      `CREATE TABLE IF NOT EXISTS kids (
  \`key\` VARCHAR(64) NOT NULL,
  slug VARCHAR(64) NOT NULL UNIQUE,
  open TINYINT(1) NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX kids_key_idx ON kids (\`key\`, slug);`,
    );
  });

  it("leaves out a named index, and refuses a name no table declares", () => {
    const indexes = [
      { name: "a_idx", columns: ["id"], unique: false, where: "" },
      { name: "b_idx", columns: ["id"], unique: false, where: " WHERE id <> ''" },
    ];
    const ddl = renderBootDdl([table({ indexes })], "postgres", ["a_idx"]);
    expect(ddl).not.toContain("a_idx");
    expect(ddl).toContain("CREATE INDEX IF NOT EXISTS b_idx ON kids (id) WHERE id <> '';");
    expect(() => renderBootDdl([table({ indexes })], "postgres", ["gone_idx"])).toThrow(
      /gone_idx/u,
    );
  });
});
