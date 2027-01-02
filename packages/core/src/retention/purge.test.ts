import { afterEach, describe, expect, it, vi } from "vitest";
import type { BuildReferenceLifecycle, DatabaseAdapter } from "../adapters/database.ts";
import { createDatabaseCaptureQueue } from "../jobs/db-queue/index.ts";
import { BuildComponentModel } from "../models/build-component.ts";
import { CaptureJobModel } from "../models/capture-job.ts";
import { LabelModel } from "../models/label.ts";
import { PackageUsageModel } from "../models/usage.ts";
import type { Project } from "../schema/project.ts";
import { createTestProject } from "../test-helpers/create-project.ts";
import { makeDatabase, makeStorage } from "../test-helpers/fake-adapters.ts";
import { PROJECT_ROW_DEFAULTS } from "../test-helpers/row-defaults.ts";
import { Retention } from "./purge.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

function retentionTables(db: DatabaseAdapter) {
  return {
    builds: db.tables.builds,
    buildLabels: db.tables.buildLabels,
    baselines: db.tables.baselines,
  };
}

function baselineTables(db: DatabaseAdapter) {
  return { baselines: db.tables.baselines };
}

describe("Retention.preview", () => {
  it("counts what purge would remove, and removes nothing", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await createTestProject(db, db.tables);
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    await db.insert(db.tables.builds, {
      id: "b-old",
      projectId: project.id,
      gitSha: "s",
      gitBranch: "feature",
      isDefault: false,
      status: "approved",
      snapshotCount: 0,
      changedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      inheritedCount: 0,
      createdAt: old,
      updatedAt: old,
    });
    const retention = new Retention(db, storage, retentionTables(db));
    const options = { ttlDays: 30, keepLatestPerBranch: false, branchTtlDays: 30 };
    expect(await retention.preview(project, options)).toEqual({
      builds: 1,
      pending: 0,
      staleBranches: 1,
    });
    expect(await retention.preview(project, { ...options, branchTtlDays: null })).toMatchObject({
      staleBranches: 0,
    });
    // Keeping the latest per branch spares the only build of its branch; nothing was deleted.
    expect(
      (await retention.preview(project, { ...options, keepLatestPerBranch: true })).builds,
    ).toBe(0);
    expect(await db.list(db.tables.builds)).toHaveLength(1);
  });
});

describe("Retention", () => {
  it("purges expired terminal builds", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const now = new Date();

    // Insert a project row so purge can reference it
    const project = {
      ...PROJECT_ROW_DEFAULTS,
      id: "p1",
      name: "Test",
      slug: "test",
      gitRepository: null,
      gitDefaultBranch: "main",
      pixelThreshold: 0.1,
      maxDiffRatio: 0.01,
      publicBranchRegex: null,
      executePlay: false,
      playTimeoutMs: 10_000,
      storybookMeta: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    await db.insert(db.tables.projects, project);

    // Insert builds: one old approved, one recent approved
    // Old build created 60 days ago
    const oldDate = new Date(now.getTime() - 60 * 86_400_000).toISOString();
    // Recent build created 1 day ago
    const recentDate = new Date(now.getTime() - 1 * 86_400_000).toISOString();

    await db.insert(db.tables.builds, {
      id: "b-old",
      projectId: "p1",
      gitSha: "sha-old",
      gitBranch: "main",
      isDefault: true,
      status: "approved",
      snapshotCount: 0,
      changedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      inheritedCount: 0,
      createdAt: oldDate,
      updatedAt: oldDate,
    });
    await db.insert(db.tables.builds, {
      id: "b-recent",
      projectId: "p1",
      gitSha: "sha-recent",
      gitBranch: "main",
      isDefault: true,
      status: "approved",
      snapshotCount: 0,
      changedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      inheritedCount: 0,
      createdAt: recentDate,
      updatedAt: recentDate,
    });

    const usage = new PackageUsageModel(db);
    const usageRow = {
      storyImportPath: "src/Card.stories.tsx",
      packageName: "@acme/ds",
      modulePath: "node_modules/@acme/ds/dist/Button.js",
    };
    await usage.replaceForBuild("p1", "b-old", [usageRow]);
    await usage.replaceForBuild("p1", "b-recent", [usageRow]);

    const retention = new Retention(db, storage, retentionTables(db));
    const result = await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });

    // B-old should be purged, b-recent should remain
    expect(result.removedBuilds).toBe(1);
    const remaining = await db.list(db.tables.builds);
    expect(remaining.length).toBe(1);
    expect(remaining[0]?.["id"]).toBe("b-recent");
    // Usage rows go with the build explicitly (the fake has no FK cascade)
    expect(await usage.listForBuild("b-old")).toEqual([]);
    expect(await usage.listForBuild("b-recent")).toHaveLength(1);
  });

  it("keeps persistent builds and purges the rest", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const project = await createTestProject(db, db.tables);
    const insertBuild = async (id: string): Promise<unknown> =>
      await db.insert(db.tables.builds, {
        id,
        projectId: project.id,
        gitSha: id,
        gitBranch: "main",
        isDefault: false,
        status: "approved",
        snapshotCount: 0,
        changedCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        inheritedCount: 0,
        createdAt: old,
        updatedAt: old,
      });
    await Promise.all(["b-persistent", "b-plain"].map((id) => insertBuild(id)));
    await new LabelModel(db).attach(project.id, "b-persistent", "persistent", "true");

    const retention = new Retention(db, storage, retentionTables(db));
    const result = await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });

    expect(result.removedBuilds).toBe(1);
    expect((await db.list(db.tables.builds)).map((row) => row["id"])).toEqual(["b-persistent"]);
  });

  it("purges old cancelled builds like failed ones, and keeps reviewing ones", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const project = await createTestProject(db, db.tables);
    const insertBuild = async (id: string, status: string): Promise<unknown> =>
      await db.insert(db.tables.builds, {
        id,
        projectId: project.id,
        gitSha: id,
        gitBranch: "main",
        isDefault: false,
        status,
        snapshotCount: 0,
        changedCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        inheritedCount: 0,
        createdAt: old,
        updatedAt: old,
      });
    await Promise.all(
      [
        ["b-cancelled", "cancelled"],
        ["b-failed", "failed"],
        ["b-reviewing", "reviewing"],
      ].map(async ([id, status]) => await insertBuild(id ?? "", status ?? "")),
    );

    const retention = new Retention(db, storage, retentionTables(db));
    const result = await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });

    expect(result.removedBuilds).toBe(2);
    expect((await db.list(db.tables.builds)).map((row) => row["id"])).toEqual(["b-reviewing"]);
  });

  it("purges stale baseline branches via TTL", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const now = new Date();
    const project = {
      ...PROJECT_ROW_DEFAULTS,
      id: "p1",
      name: "Test",
      slug: "test",
      gitRepository: null,
      gitDefaultBranch: "main",
      pixelThreshold: 0.1,
      maxDiffRatio: 0.01,
      publicBranchRegex: null,
      executePlay: false,
      playTimeoutMs: 10_000,
      storybookMeta: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    await db.insert(db.tables.projects, project);

    const oldDate = new Date(now.getTime() - 40 * 86_400_000).toISOString();
    const recentDate = new Date(now.getTime() - 5 * 86_400_000).toISOString();

    await db.insert(db.tables.builds, {
      id: "b-stale",
      projectId: "p1",
      gitSha: "sha-stale",
      gitBranch: "feature/stale",
      isDefault: false,
      status: "approved",
      snapshotCount: 0,
      changedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      inheritedCount: 0,
      createdAt: oldDate,
      updatedAt: oldDate,
    });
    await db.insert(db.tables.builds, {
      id: "b-fresh",
      projectId: "p1",
      gitSha: "sha-fresh",
      gitBranch: "feature/fresh",
      isDefault: false,
      status: "approved",
      snapshotCount: 0,
      changedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      inheritedCount: 0,
      createdAt: recentDate,
      updatedAt: recentDate,
    });
    await db.insert(db.tables.builds, {
      id: "b-main",
      projectId: "p1",
      gitSha: "sha-main",
      gitBranch: "main",
      isDefault: true,
      status: "approved",
      snapshotCount: 0,
      changedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      inheritedCount: 0,
      createdAt: oldDate,
      updatedAt: oldDate,
    });

    const { BaselineModel } = await import("../models/baseline.ts");
    const baselineModel = new BaselineModel(db, baselineTables(db), storage);
    await storage.write("src.png", Buffer.from([1]));
    await baselineModel.upsert("p1", "s1", "desktop", "feature/stale", "snap1", "src.png");
    await baselineModel.upsert("p1", "s1", "desktop", "feature/fresh", "snap2", "src.png");
    await baselineModel.upsert("p1", "s1", "desktop", "main", "snap3", "src.png");

    const retention = new Retention(db, storage, retentionTables(db));
    const result = await retention.purgeStaleBranches(project, 30);
    expect(result.removedBranches).toBe(1);
    expect(result.removedBaselines).toBe(1);
    const remaining = await baselineModel.list("p1");
    // oxlint-disable-next-line unicorn/no-array-sort, unicorn/no-useless-spread -- toSorted not available in type-aware lint lib
    expect([...remaining.map((b) => b.branch)].sort()).toEqual(["feature/fresh", "main"]);
  });

  it("never purges the default branch", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const now = new Date();
    const project = {
      ...PROJECT_ROW_DEFAULTS,
      id: "p1",
      name: "Test",
      slug: "test",
      gitRepository: null,
      gitDefaultBranch: "main",
      pixelThreshold: 0.1,
      maxDiffRatio: 0.01,
      publicBranchRegex: null,
      executePlay: false,
      playTimeoutMs: 10_000,
      storybookMeta: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    await db.insert(db.tables.projects, project);
    const oldDate = new Date(now.getTime() - 40 * 86_400_000).toISOString();
    await db.insert(db.tables.builds, {
      id: "b-main",
      projectId: "p1",
      gitSha: "sha-main",
      gitBranch: "main",
      isDefault: true,
      status: "approved",
      snapshotCount: 0,
      changedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      inheritedCount: 0,
      createdAt: oldDate,
      updatedAt: oldDate,
    });
    const { BaselineModel } = await import("../models/baseline.ts");
    const baselineModel = new BaselineModel(db, baselineTables(db), storage);
    await storage.write("src.png", Buffer.from([1]));
    await baselineModel.upsert("p1", "s1", "desktop", "main", "snap1", "src.png");
    const retention = new Retention(db, storage, retentionTables(db));
    const result = await retention.purgeStaleBranches(project, 30);
    expect(result.removedBranches).toBe(0);
    expect(result.removedBaselines).toBe(0);
  });

  it("sweeps unreferenced content-addressed screenshots after a purge, and never fails it", async () => {
    const { db } = makeDatabase();
    const { storage, objects } = makeStorage();
    const now = new Date().toISOString();
    const project = {
      ...PROJECT_ROW_DEFAULTS,
      id: "p1",
      name: "Test",
      slug: "test",
      gitRepository: null,
      gitDefaultBranch: "main",
      pixelThreshold: 0.1,
      maxDiffRatio: 0.01,
      publicBranchRegex: null,
      executePlay: false,
      playTimeoutMs: 10_000,
      storybookMeta: null,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(db.tables.projects, project);
    objects.set("p1/content/" + "a".repeat(64) + ".png", Buffer.from("orphan"));
    const retention = new Retention(db, storage, retentionTables(db));

    await retention.purge(project as never, { ttlDays: 30, keepLatestPerBranch: true });

    // First sighting: kept, and remembered so a later purge can reclaim it.
    expect(objects.has("p1/content/" + "a".repeat(64) + ".png")).toBe(true);
    expect(objects.has("p1/content/.sweep.json")).toBe(true);

    storage.list = async () => {
      throw new Error("storage down");
    };
    await expect(
      retention.purge(project as never, { ttlDays: 30, keepLatestPerBranch: true }),
    ).resolves.toBeDefined();
  });
});

async function insertApprovedBuild(db: DatabaseAdapter, id: string, projectId: string, at: string) {
  await db.insert(db.tables.builds, {
    id,
    projectId,
    gitSha: id,
    gitBranch: "main",
    isDefault: false,
    status: "approved",
    snapshotCount: 0,
    changedCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    inheritedCount: 0,
    createdAt: at,
    updatedAt: at,
  });
}

/** A project with one expired approved build, and a stub capability that protects every claim. */
async function pass() {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
  await db.insert(db.tables.projects, {
    id: "p1",
    name: "Test",
    slug: "test",
    gitDefaultBranch: "main",
    createdAt: old,
    updatedAt: old,
  });
  await db.insert(db.tables.builds, {
    id: "b-old",
    projectId: "p1",
    gitSha: "sha",
    gitBranch: "feature/x",
    status: "approved",
    createdAt: old,
    updatedAt: old,
  });
  objects.set("p1/builds/b-old/storybook/index.html", Buffer.from("x"));
  const claimDeletion = vi.fn(async () => await Promise.resolve("protected" as const));
  const lifecycle = {
    listDeleting: async () => await Promise.resolve([]),
    claimDeletion,
  } as unknown as BuildReferenceLifecycle;
  const project = (await db.list(db.tables.projects))[0] as unknown as Project;
  const retention = new Retention(db, storage, {
    builds: db.tables.builds,
    buildLabels: db.tables.buildLabels,
    baselines: db.tables.baselines,
  });
  return { db, objects, lifecycle, claimDeletion, project, retention };
}

describe("Retention and the lifecycle capability", () => {
  it("stays fenced when the capability is cleared while the candidates are selected", async () => {
    const { db, objects, lifecycle, claimDeletion, project, retention } = await pass();
    Object.assign(db, { buildReferenceLifecycle: lifecycle });
    const list = db.list.bind(db);
    // The capability goes away during the first read of the pass (a setup rerun).
    vi.spyOn(db, "list").mockImplementation(async (...args) => {
      Object.assign(db, { buildReferenceLifecycle: undefined });
      return await list(...args);
    });

    const result = await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });

    expect(claimDeletion).toHaveBeenCalledWith("p1", "b-old");
    expect(result.protectedBuilds).toBe(1);
    expect(await db.get(db.tables.builds, "b-old")).not.toBeNull();
    expect(objects.has("p1/builds/b-old/storybook/index.html")).toBe(true);
  });

  it("uses the capability the caller resolved for its pass, whatever the database says now", async () => {
    const { db, objects, lifecycle, claimDeletion, project, retention } = await pass();

    const result = await retention.purge(project, {
      ttlDays: 30,
      keepLatestPerBranch: false,
      lifecycle,
    });

    expect(claimDeletion).toHaveBeenCalledOnce();
    expect(result.protectedBuilds).toBe(1);
    expect(await db.get(db.tables.builds, "b-old")).not.toBeNull();
    expect(objects.has("p1/builds/b-old/storybook/index.html")).toBe(true);
  });

  it("does not pick up a capability that appears after the caller found none", async () => {
    const { db, lifecycle, claimDeletion, project, retention } = await pass();
    Object.assign(db, { buildReferenceLifecycle: lifecycle });

    // The caller's pass found no capability (explicit `undefined`): the snapshot stands.
    const result = await retention.purge(project, {
      ttlDays: 30,
      keepLatestPerBranch: false,
      lifecycle: undefined,
    });

    expect(claimDeletion).not.toHaveBeenCalled();
    expect(result.protectedBuilds).toBeUndefined();
  });

  it("deletes through the unfenced path only on a database that never had the capability", async () => {
    const { db, project, retention } = await pass();

    const result = await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });

    expect(result.protectedBuilds).toBeUndefined();
    expect(result.removedBuilds).toBe(1);
    expect(await db.get(db.tables.builds, "b-old")).toBeNull();
  });
});

describe("Retention and the database queue", () => {
  const DAY = 86_400_000;
  const old = Date.now() - 60 * DAY;

  it("removes a purged build's job and attempt rows, whatever their status", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await createTestProject(db, db.tables);
    await insertApprovedBuild(db, "b-old", project.id, new Date(old).toISOString());
    await insertApprovedBuild(db, "b-new", project.id, new Date().toISOString());
    const queue = createDatabaseCaptureQueue(db);
    await queue.enqueue({ buildId: "b-old" });
    await queue.enqueue({ buildId: "b-old", shard: "s1" });
    await queue.enqueue({ buildId: "b-new" });
    const running = await queue.poll();
    expect(running).not.toBeNull();
    // Queueing a build stamps it (and so touches it); put its age back before the purge.
    await db.update(db.tables.builds, "b-old", { updatedAt: new Date(old).toISOString() });

    const retention = new Retention(db, storage, retentionTables(db));
    const result = await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });

    expect(result.removedBuilds).toBe(1);
    const left = (await db.list(db.tables.captureJobs)) as unknown as { buildId: string | null }[];
    expect(left.length).toBeGreaterThan(0);
    expect(left.every((row) => row.buildId === "b-new")).toBe(true);
  });

  it("removes a purged build's component rows and keeps those of builds it keeps", async () => {
    const { db } = makeDatabase();
    const { storage, objects } = makeStorage();
    const project = await createTestProject(db, db.tables);
    await insertApprovedBuild(db, "b-old", project.id, new Date(old).toISOString());
    await insertApprovedBuild(db, "b-new", project.id, new Date().toISOString());
    const components = new BuildComponentModel(db);
    const row = { importPath: "src/A.stories.tsx", title: "A", storyCount: 1, hash: "h" };
    await components.replaceForBuild(project.id, "b-old", [row]);
    await components.replaceForBuild(project.id, "b-new", [row]);
    objects.set(`${project.id}/builds/b-old/catalog.json`, Buffer.from("{}"));

    const retention = new Retention(db, storage, retentionTables(db));
    await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });

    expect(await components.listByBuild("b-old")).toEqual([]);
    expect(await components.listByBuild("b-new")).toHaveLength(1);
    expect(objects.has(`${project.id}/builds/b-old/catalog.json`)).toBe(false);
  });

  it("purges finished jobs older than the cutoff and keeps queued, running and recent ones", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await createTestProject(db, db.tables);
    const aged = createDatabaseCaptureQueue(db, { kinds: ["notify"], now: () => old });
    const finished = await aged.enqueueJob({ kind: "notify" });
    await aged.ack((await aged.poll())!);
    const running = await aged.enqueueJob({ kind: "notify" });
    await aged.poll();
    const waiting = await aged.enqueueJob({ kind: "notify" });
    const recent = createDatabaseCaptureQueue(db, { kinds: ["publish"] });
    const fresh = await recent.enqueueJob({ kind: "publish" });
    await recent.ack((await recent.poll())!);

    const retention = new Retention(db, storage, retentionTables(db));
    await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });

    const model = new CaptureJobModel(db);
    expect(await model.get(finished)).toBeNull();
    expect(await model.get(`${finished}:1`)).toBeNull();
    expect((await model.get(running))?.status).toBe("running");
    expect((await model.get(waiting))?.status).toBe("queued");
    expect((await model.get(fresh))?.status).toBe("done");
  });

  it("does not let a failing job purge block the purge", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const project = await createTestProject(db, db.tables);
    const original = db.list.bind(db);
    db.list = (async (table: never, options?: never) => {
      if (table === db.tables.captureJobs) {
        throw new Error("jobs table unavailable");
      }
      return await original(table, options);
    }) as typeof db.list;

    const retention = new Retention(db, storage, retentionTables(db));
    const result = await retention.purge(project, { ttlDays: 30, keepLatestPerBranch: false });
    expect(result.removedBuilds).toBe(0);
  });
});
