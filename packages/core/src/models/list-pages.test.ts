import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { col } from "./columns.ts";
import { listAllPaged, listPages } from "./list-pages.ts";

const NOW = "2025-01-01T00:00:00.000Z";

async function seed(count: number) {
  const { db } = makeDatabase();
  for (let index = 0; index < count; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- ids ascend with the loop
    await db.insert(db.tables.builds, {
      id: `b${String(index).padStart(3, "0")}`,
      projectId: index % 2 === 0 ? "p" : "q",
      gitSha: "s",
      gitBranch: "main",
      status: "approved",
      changedFiles: "x".repeat(100),
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  return db;
}

describe("listPages", () => {
  it("visits every row once, a bounded page at a time, reading only the named columns", async () => {
    const db = await seed(7);
    const list = vi.spyOn(db, "list");
    const seen: string[] = [];
    for await (const page of listPages<{ id: string; gitBranch: string }>(db, db.tables.builds, {
      columns: ["gitBranch"],
      pageSize: 3,
    })) {
      expect(page.length).toBeLessThanOrEqual(3);
      for (const row of page) {
        expect(Object.keys(row).toSorted()).toEqual(["gitBranch", "id"]);
        seen.push(row.id);
      }
    }
    expect(seen).toEqual(["b000", "b001", "b002", "b003", "b004", "b005", "b006"]);
    expect(list).toHaveBeenCalledTimes(3);
    for (const [, options] of list.mock.calls) expect(options?.limit).toBe(3);
  });

  it("stops after an exact multiple of the page size when the next page is empty", async () => {
    const db = await seed(6);
    const pages: number[] = [];
    for await (const page of listPages(db, db.tables.builds, { columns: [], pageSize: 3 })) {
      pages.push(page.length);
    }
    expect(pages).toEqual([3, 3]);
  });

  it("applies the filter on every page and yields nothing for no rows", async () => {
    const db = await seed(7);
    const where = eq(col(db.tables.builds, "projectId"), "p");
    const ids = (await listAllPaged(db, db.tables.builds, { where, columns: [], pageSize: 2 })).map(
      (row) => row.id,
    );
    expect(ids).toEqual(["b000", "b002", "b004", "b006"]);
    const none = eq(col(db.tables.builds, "projectId"), "nobody");
    expect(await listAllPaged(db, db.tables.builds, { where: none })).toEqual([]);
  });

  it("keeps walking when rows are removed during the walk", async () => {
    const db = await seed(5);
    const seen: string[] = [];
    for await (const page of listPages(db, db.tables.builds, { columns: [], pageSize: 2 })) {
      for (const row of page) {
        seen.push(row.id);
        // oxlint-disable-next-line no-await-in-loop -- remove as we go
        await db.remove(db.tables.builds, row.id);
      }
    }
    expect(seen).toEqual(["b000", "b001", "b002", "b003", "b004"]);
  });
});
