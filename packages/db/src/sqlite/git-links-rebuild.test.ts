import { describe, expect, it } from "vitest";
import { DDL, tableColumns } from "./boot-ddl.ts";
import { gitLinksRebuildStatements, hasGitConnectionKey } from "./git-links-rebuild.ts";

describe("gitLinksRebuildStatements", () => {
  const statements = gitLinksRebuildStatements();

  it("builds the copy from the current table, without the connection key", () => {
    expect(statements[0]).toBe("DROP TABLE IF EXISTS git_repository_links_new");
    expect(statements[1]).toMatch(/^CREATE TABLE git_repository_links_new \(/u);
    expect(statements[1]).toContain("connection_id TEXT NOT NULL,");
    expect(statements[1]).not.toContain("git_connections");
  });

  it("copies every column by name", () => {
    const names = (tableColumns(DDL).get("git_repository_links") ?? []).map(
      (column) => column.split(/\s+/u)[0],
    );
    const list = names.join(", ");

    expect(statements[2]).toBe(
      `INSERT INTO git_repository_links_new (${list}) SELECT ${list} FROM git_repository_links`,
    );
  });

  it("swaps the table in, then restores its three indexes", () => {
    expect(statements.slice(3, 5)).toEqual([
      "DROP TABLE git_repository_links",
      "ALTER TABLE git_repository_links_new RENAME TO git_repository_links",
    ]);
    expect(statements.slice(5)).toHaveLength(3);
  });

  it("recognises a table that still has the key", () => {
    expect(hasGitConnectionKey("connection_id TEXT NOT NULL REFERENCES git_connections(id)")).toBe(
      true,
    );
    expect(hasGitConnectionKey("connection_id TEXT NOT NULL,")).toBe(false);
    expect(hasGitConnectionKey()).toBe(false);
  });
});
