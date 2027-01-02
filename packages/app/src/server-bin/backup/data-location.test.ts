import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import { createLocalStorage } from "@storyshelf/core/storage/local";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { locateData } from "./data-location.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "storyshelf-location-")));

/** An adapter of another kind; any query on it fails the test. */
function other(name: string, kind: string): { metadata: { name: string; kind: string } } {
  return { metadata: { name, kind } };
}

describe("locateData", () => {
  it("asks the adapters, which need not share a directory", async () => {
    const database = createSqliteDatabase(join(dir, "db/shelf.db"));
    const storage = createLocalStorage(join(dir, "objects"));
    expect(await locateData({ database, storage })).toEqual({
      database: join(dir, "db/shelf.db"),
      storage: join(dir, "objects"),
    });
    await database.lifecycle?.teardown();
  });

  it("reads rows that are objects, as better-sqlite3 answers", async () => {
    const database = {
      ...other("better-sqlite3", "better-sqlite3"),
      all: async () => await Promise.resolve([{ seq: 0, name: "main", file: "/data/shelf.db" }]),
    } as unknown as DatabaseAdapter;
    const found = await locateData({ database, storage: createLocalStorage(dir) });
    expect(found.database).toBe("/data/shelf.db");
  });

  it.each(["postgres", "mysql", "turso", "d1"])(
    "refuses %s with a line naming the guide",
    async (kind) => {
      const database = other(`the-${kind}`, kind) as unknown as DatabaseAdapter;
      const refused = locateData({ database, storage: createLocalStorage(dir) });
      await expect(refused).rejects.toThrow(
        new RegExp(`the-${kind} database.*https://storyshelf\\.dev/guides/backup-restore/$`, "u"),
      );
    },
  );

  it("refuses cloud storage and a database in memory", async () => {
    const database = createSqliteDatabase(":memory:");
    const cloud = other("S3", "s3") as unknown as StorageAdapter;
    await expect(locateData({ database, storage: cloud })).rejects.toThrow(/uses S3\. Use/u);
    await expect(locateData({ database, storage: createLocalStorage(dir) })).rejects.toThrow(
      /in memory/u,
    );
    await database.lifecycle?.teardown();
  });
});
