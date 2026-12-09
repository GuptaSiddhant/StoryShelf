import { getTableColumns } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { LIST_PAGE_SIZE } from "../models/list-pages.ts";
import { createTestProject } from "../test-helpers/create-project.ts";
import { makeDatabase, makeStorage } from "../test-helpers/fake-adapters.ts";
import { dropLiveHashes } from "./manifest-scan.ts";
import { pendingCandidates } from "./pending.ts";
import { Retention } from "./purge.ts";

/** Build columns that hold large JSON text; no sweep query may bring them back (#1636). */
const WIDE_BUILD_COLUMNS = ["changedFiles", "affectedImportPaths", "testResults"];

/** More builds than one page, so a read that is not paged returns more than a page. */
const BUILDS = LIST_PAGE_SIZE * 2 + 37;

const OLD = new Date(Date.now() - 90 * 86_400_000).toISOString();

async function seed() {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const project = await createTestProject(db, db.tables);
  for (let index = 0; index < BUILDS; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- ids ascend with the loop
    await db.insert(db.tables.builds, {
      id: `b${String(index).padStart(5, "0")}`,
      projectId: project.id,
      gitSha: `sha${index}`,
      gitBranch: index % 3 === 0 ? project.gitDefaultBranch : `feature-${index % 50}`,
      isDefault: false,
      status: index % 25 === 0 ? "pending" : index % 31 === 0 ? "skipped" : "approved",
      skippedFromBuildId: index % 31 === 0 ? "b00001" : null,
      snapshotCount: 0,
      changedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      inheritedCount: 0,
      changedFiles: JSON.stringify(["src/a.tsx"]),
      affectedImportPaths: JSON.stringify(["src/a.tsx"]),
      testResults: JSON.stringify([]),
      createdAt: OLD,
      updatedAt: OLD,
    });
  }
  const tables = {
    builds: db.tables.builds,
    buildLabels: db.tables.buildLabels,
    baselines: db.tables.baselines,
  };
  return { db, storage, project, retention: new Retention(db, storage, tables) };
}

/** Every `list` the callback makes, as the options the adapter received and the rows it returned. */
async function recordLists(db: DatabaseAdapter, run: () => Promise<unknown>) {
  const original = db.list.bind(db);
  const calls: { table: string; limit?: number; columns?: readonly string[]; rows: number }[] = [];
  const names = new Map(Object.entries(db.tables).map(([key, table]) => [table, key]));
  vi.spyOn(db, "list").mockImplementation(async (table, options) => {
    const rows = await original(table, options);
    calls.push({
      table: names.get(table) ?? "?",
      ...(options?.limit === undefined ? {} : { limit: options.limit }),
      ...(options?.columns === undefined ? {} : { columns: options.columns }),
      rows: rows.length,
    });
    return rows;
  });
  await run();
  return calls;
}

function expectBounded(calls: Awaited<ReturnType<typeof recordLists>>): void {
  const builds = calls.filter((call) => call.table === "builds");
  expect(builds.length).toBeGreaterThan(0);
  for (const call of builds) {
    // A limit on every read: no single call can return the table.
    expect(call.limit, "builds list has a limit").toBeDefined();
    expect(call.rows).toBeLessThanOrEqual(LIST_PAGE_SIZE + 1);
    // A projection on every read, and none of the wide columns in it.
    expect(call.columns, "builds list names its columns").toBeDefined();
    for (const wide of WIDE_BUILD_COLUMNS) expect(call.columns).not.toContain(wide);
  }
}

describe("the retention sweep's reads are bounded (#1636)", () => {
  it("the seeded table really has more than one page of builds with wide columns", async () => {
    const { db } = await seed();
    expect(Object.keys(getTableColumns(db.tables.builds))).toEqual(
      expect.arrayContaining(WIDE_BUILD_COLUMNS),
    );
    expect((await db.list(db.tables.builds)).length).toBe(BUILDS);
  });

  it("branch GC reads builds a page at a time, two columns each", async () => {
    const { db, project, retention } = await seed();
    const calls = await recordLists(db, async () => {
      expect(await retention.purgeStaleBranches(project, 30)).toMatchObject({
        removedBranches: 50,
      });
    });
    expectBounded(calls);
    expect(calls.filter((call) => call.table === "builds").length).toBeGreaterThan(1);
  });

  it("build purge selects its candidates a page at a time, ids only", async () => {
    const { db, project, retention } = await seed();
    const calls = await recordLists(db, async () => {
      const result = await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: true });
      expect(result.removedBuilds).toBeGreaterThan(0);
    });
    expectBounded(calls);
  });

  it("pending-build rules read only the columns they use", async () => {
    const { db, project } = await seed();
    const calls = await recordLists(db, async () => {
      const found = await pendingCandidates(db, project.id, new Date().toISOString());
      expect(found.length).toBeGreaterThan(0);
    });
    expectBounded(calls);
  });

  it("the live-manifest scan walks builds a page at a time", async () => {
    const { db, storage } = await seed();
    const calls = await recordLists(db, async () => {
      expect(await dropLiveHashes({ db, storage }, new Set(["a".repeat(64)]))).toBe(true);
    });
    expectBounded(calls);
    expect(calls.filter((call) => call.table === "builds")).toHaveLength(3);
  });
});
