/** What SQLite does its own way: no fence row before a mutation, the lists in one statement, waiting. */
import { createShelfLogger } from "@storyshelf/core/logger";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBuildReferenceLifecycle } from "./build-reference-lifecycle.ts";
import { createSqliteDatabase } from "./index.ts";
import { sqliteLifecycle } from "./lifecycle-dialect.ts";
import { schema } from "./schema/index.ts";

const now = "2026-01-01T00:00:00.000Z";
const owner = { projectId: "p", type: "baseline", id: "a" } as const;
let dir = "";
let path = "";

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "storyshelf-sqlite-dialect-"));
  path = join(dir, "db.sqlite");
  const db = createSqliteDatabase(path);
  await db.lifecycle?.setup({ config: {}, logger: createShelfLogger({ level: "silent" }) });
  await db.insert(schema.projects, {
    id: "p",
    name: "P",
    slug: "p",
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(schema.builds, {
    id: "one",
    projectId: "p",
    gitSha: "one",
    gitBranch: "main",
    createdAt: now,
    updatedAt: now,
  });
  await db.lifecycle?.teardown();
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Read through a connection of its own. */
function rows(query: string): unknown[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare(query).all();
  } finally {
    db.close();
  }
}

const generations = (): unknown[] => rows("SELECT generation FROM build_reference_generations");

describe("the fence", () => {
  it("answers zero for an owner without a row and leaves it without one", async () => {
    const dialect = sqliteLifecycle(path);
    const generation = await dialect.transaction(
      "once",
      async (tx) => await dialect.lockFence(tx, owner),
    );
    expect(generation).toBe(0);
    expect(generations()).toEqual([]);
  });

  it("gets its row from the first advance and counts on from there", async () => {
    const dialect = sqliteLifecycle(path);
    const seen = await dialect.transaction("once", async (tx) => {
      await dialect.advance(tx, owner);
      const first = await dialect.lockFence(tx, owner);
      await dialect.advance(tx, owner);
      return [first, await dialect.lockFence(tx, owner)];
    });
    expect(seen).toEqual([1, 2]);
    expect(generations()).toMatchObject([{ generation: 2 }]);
  });
});

describe("statements of its own", () => {
  it("pins a build once and says whether the pin is new", async () => {
    const dialect = sqliteLifecycle(path);
    const added = await dialect.transaction("once", async (tx) => [
      await dialect.addReference(tx, owner, "one"),
      await dialect.addReference(tx, owner, "one"),
    ]);
    expect(added).toEqual([true, false]);
  });

  it("releases more hashes than SQLite takes parameters, and a recorded one keeps its time", async () => {
    const dialect = sqliteLifecycle(path);
    const hashes = Array.from({ length: 40_000 }, (_, index) => `h"${index}`);
    await dialect.transaction("once", async (tx) => {
      await dialect.recordReleases(tx, "one", ['h"7'], now);
      await dialect.recordReleases(tx, "one", hashes, "2026-02-02T00:00:00.000Z");
    });
    expect(rows("SELECT COUNT(*) AS n FROM build_content_releases")).toMatchObject([{ n: 40_000 }]);
    expect(
      rows(
        `SELECT content_hash, build_id FROM build_content_releases WHERE released_at = '${now}'`,
      ),
    ).toMatchObject([{ content_hash: 'h"7', build_id: "one" }]);
  });
});

describe("the write lock", () => {
  it("says when it is taken, then waits for it", async () => {
    const holder = new DatabaseSync(path);
    try {
      holder.exec("BEGIN IMMEDIATE");
      const contended = vi.fn(() => {
        if (contended.mock.calls.length === 1) holder.exec("COMMIT");
      });
      expect(await createBuildReferenceLifecycle(path, contended).referenceGeneration(owner)).toBe(
        0,
      );
      expect(contended).toHaveBeenCalledTimes(1);
    } finally {
      holder.close();
    }
  });

  it("rolls everything back when the work throws", async () => {
    const dialect = sqliteLifecycle(path);
    const failing = dialect.transaction("once", async (tx) => {
      await dialect.advance(tx, owner);
      throw new Error("stop");
    });
    await expect(failing).rejects.toThrow("stop");
    expect(generations()).toEqual([]);
  });

  it("refuses an in-memory database, which no second connection can share", async () => {
    await expect(createBuildReferenceLifecycle(":memory:").listDeleting("p")).rejects.toThrow(
      "Reference lifecycle requires a shared SQLite file",
    );
  });
});
