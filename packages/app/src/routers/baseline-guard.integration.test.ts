import {
  ReferenceGenerationConflict,
  type BuildReferenceLifecycle,
  type DatabaseAdapter,
  type TxStore,
} from "@storyshelf/core/adapter/database";
import { BaselineModel, SnapshotModel } from "@storyshelf/core/models";
import type { Build, Project, Snapshot } from "@storyshelf/core/schema";
import { PROJECT_ROW_DEFAULTS } from "@storyshelf/core/test-helpers";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { crc32, deflateSync } from "node:zlib";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubRunner } from "../test-runner.ts";

const silentLogger = pino({ level: "silent" });
const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";
const BASE = "/api/v1/projects/test-project/builds";

const project: Project = {
  ...PROJECT_ROW_DEFAULTS,
  id: "p1",
  name: "Test Project",
  slug: "test-project",
  gitRepository: "owner/repo",
  gitDefaultBranch: "main",
  pixelThreshold: 0.1,
  maxDiffRatio: 0.01,
  publicBranchRegex: null,
  executePlay: false,
  playTimeoutMs: 10_000,
  storybookMeta: null,
  createdAt: T1,
  updatedAt: T1,
};

function featureBuild(id: string): Build {
  return {
    id,
    projectId: "p1",
    gitSha: `sha-${id}`,
    gitBranch: "feature/x",
    isDefault: false,
    authorEmail: null,
    authorName: null,
    message: null,
    public: false,
    status: "reviewing",
    snapshotCount: 0,
    changedCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    inheritedCount: 0,
    affectedOnly: true,
    baselineSha: null,
    changedFiles: null,
    affectedImportPaths: null,
    createdAt: T1,
    updatedAt: T1,
  } as Build;
}

type Tracking = Pick<Snapshot, "baselineId" | "baselineVersion">;
const CURRENT_TRACKING: Tracking = { baselineId: "bl-main", baselineVersion: T1 };

async function setup(snapshotTracking: Tracking = CURRENT_TRACKING) {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  await db.insert(db.tables.projects, project);
  await db.insert(db.tables.builds, featureBuild("f1"));
  await db.insert(db.tables.baselines, {
    id: "bl-main",
    projectId: "p1",
    storyId: "a",
    viewportName: "desktop",
    branch: "main",
    snapshotId: "s0",
    screenshotPath: "baselines/main/a.png",
    createdAt: T1,
    updatedAt: T1,
  });
  objects.set("baselines/main/a.png", Buffer.from("main-v1"));
  objects.set("shots/f1/a.png", Buffer.from("feature"));
  await db.insert(db.tables.snapshots, {
    id: "sf1",
    projectId: "p1",
    buildId: "f1",
    storyId: "a",
    storyName: "A",
    storyTitle: "T",
    viewportName: "desktop",
    screenshotPath: "shots/f1/a.png",
    status: "changed",
    createdAt: T1,
    updatedAt: T1,
    ...snapshotTracking,
  });
  const app = createShelfApp({
    database: db,
    storage,
    logger: silentLogger,
    testing: { runner: stubRunner() },
  });
  return { app, db, objects };
}

async function post(
  app: ReturnType<typeof createShelfApp>,
  path: string,
  htmx = false,
  from?: string,
) {
  const headers: Record<string, string> = htmx ? { "hx-request": "true" } : {};
  if (from) {
    headers["hx-current-url"] = `http://localhost${from}`;
  }
  return await app.request(`${BASE}/${path}`, { method: "POST", headers });
}

async function moveMainBaseline(db: Awaited<ReturnType<typeof setup>>["db"]) {
  await db.update(db.tables.baselines, "bl-main", { updatedAt: T2 });
}

type LifecycleHook = (db: DatabaseAdapter) => Promise<void> | void;

function testLifecycle(db: DatabaseAdapter, beforeWrite?: LifecycleHook): BuildReferenceLifecycle {
  const run = async <T>(write: (tx: TxStore) => Promise<T>): Promise<T> => {
    if (!db.transact) throw new Error("Test database requires transactions");
    return await db.transact(write);
  };
  return {
    referenceGeneration: async () => await Promise.resolve(0),
    replaceManyFencedReferences: async (changes, write) => ({
      result: await run(write),
      generations: changes.map((change) => change.expectedGeneration + 1),
    }),
    replaceFencedReferences: async (_owner, generation, _ids, write) => {
      await beforeWrite?.(db);
      return { result: await run(write), generation: generation + 1 };
    },
    claimDeletion: async () => "missing",
    listDeleting: async () => [],
    releaseBuildContent: async () => "not-deleting",
    markStorageDeleted: async () => "not-deleting",
    completeDeletion: async () => "not-deleting",
    recordContentUses: async () => [],
    contentUsage: async () => ({ bytes: 0, blobs: 0, unsized: 0 }),
    claimContent: async () => [],
    holdsContentClaim: async () => false,
    abandonContentClaim: async () => {},
    finishContentCollection: async () => {},
  };
}

describe("approval guard for changed baselines", () => {
  it("approves and writes the branch baseline when the baseline is unchanged", async () => {
    const { app, db } = await setup();

    const response = await post(app, "f1/snapshots/sf1/approve");

    expect(response.status).toBe(200);
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("approved");
    expect(await new BaselineModel(db).getFor("p1", "a", "desktop", "feature/x")).not.toBeNull();
  });

  it("approves through the lifecycle transaction", async () => {
    const { app, db } = await setup();
    Object.assign(db, { buildReferenceLifecycle: testLifecycle(db) });

    const response = await post(app, "f1/snapshots/sf1/approve");

    expect(response.status).toBe(200);
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("approved");
    expect(await new BaselineModel(db).getFor("p1", "a", "desktop", "feature/x")).not.toBeNull();
  });

  it.each([
    ["one snapshot", "f1/snapshots/sf1/approve", false],
    ["one snapshot, fenced", "f1/snapshots/sf1/approve", true],
    ["approve all", "f1/approve-all", false],
  ])("never keeps the replaced image's environment: %s", async (_kind, path, fenced) => {
    const { app, db } = await setup({ baselineId: "bl-branch", baselineVersion: T1 });
    if (fenced) Object.assign(db, { buildReferenceLifecycle: testLifecycle(db) });
    await db.insert(db.tables.baselines, {
      id: "bl-branch",
      projectId: "p1",
      storyId: "a",
      viewportName: "desktop",
      branch: "feature/x",
      browser: "chromium",
      snapshotId: "s0",
      screenshotPath: "baselines/main/a.png",
      infraHash: "old-hash",
      fingerprint: '{"engine":"chromium"}',
      createdAt: T1,
      updatedAt: T1,
    });
    await db.update(db.tables.snapshots, "sf1", { infraHash: "new-hash", browser: "chromium" });

    expect((await post(app, path)).status).toBe(200);

    const baseline = await new BaselineModel(db).getFor("p1", "a", "desktop", "feature/x");
    expect(baseline).toMatchObject({ snapshotId: "sf1", infraHash: "new-hash", fingerprint: null });
  });

  it("maps lifecycle drift to baseline_changed after the pre-check", async () => {
    const { app, db } = await setup();
    Object.assign(db, {
      buildReferenceLifecycle: testLifecycle(db, async () => {
        await moveMainBaseline(db);
      }),
    });

    const response = await post(app, "f1/snapshots/sf1/approve");

    expect(response.status).toBe(409);
    const { error } = (await response.json()) as { error: { code: string; snapshotId: string } };
    expect(error.code).toBe("baseline_changed");
    expect(error.snapshotId).toBe("sf1");
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("changed");
    expect(await new BaselineModel(db).getFor("p1", "a", "desktop", "feature/x")).toBeNull();
  });

  it("maps a lifecycle snapshot conflict without drift to a plain 409", async () => {
    const { app, db } = await setup();
    Object.assign(db, {
      buildReferenceLifecycle: testLifecycle(db, async () => {
        await db.update(db.tables.snapshots, "sf1", { updatedAt: T2 });
      }),
    });

    const response = await post(app, "f1/snapshots/sf1/approve");

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("Snapshot changed during approval");
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("changed");
    expect(await new BaselineModel(db).getFor("p1", "a", "desktop", "feature/x")).toBeNull();
  });

  it("maps a stale reference generation to a plain 409", async () => {
    const { app, db } = await setup();
    Object.assign(db, {
      buildReferenceLifecycle: testLifecycle(db, () => {
        throw new ReferenceGenerationConflict("Stale reference generation");
      }),
    });

    const response = await post(app, "f1/snapshots/sf1/approve");

    expect(response.status).toBe(409);
    expect(await response.text()).toContain("Stale reference generation");
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("changed");
  });

  it("refuses with 409 on a cancelled build: nothing is promoted to a baseline", async () => {
    const { app, db } = await setup();
    await db.update(db.tables.builds, "f1", { status: "cancelled" });

    const response = await post(app, "f1/snapshots/sf1/approve");

    expect(response.status).toBe(409);
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("changed");
    expect(await new BaselineModel(db).getFor("p1", "a", "desktop", "feature/x")).toBeNull();
  });

  it("refuses with 409 when the baseline changed after the diff", async () => {
    const { app, db } = await setup();
    await moveMainBaseline(db);

    const response = await post(app, "f1/snapshots/sf1/approve");

    expect(response.status).toBe(409);
    const { error } = (await response.json()) as { error: { code: string; snapshotId: string } };
    expect(error.code).toBe("baseline_changed");
    expect(error.snapshotId).toBe("sf1");
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("changed");
    expect(await new BaselineModel(db).getFor("p1", "a", "desktop", "feature/x")).toBeNull();
  });

  it("approves a stale snapshot when forced", async () => {
    const { app, db } = await setup();
    await moveMainBaseline(db);

    const response = await post(app, "f1/snapshots/sf1/approve?force=true");

    expect(response.status).toBe(200);
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("approved");
  });

  it("treats legacy snapshots without tracking as approvable", async () => {
    const { app, db } = await setup({ baselineId: null, baselineVersion: null });
    await moveMainBaseline(db);

    const response = await post(app, "f1/snapshots/sf1/approve");

    expect(response.status).toBe(200);
  });

  it("refuses when the recorded baseline was removed", async () => {
    const { app, db } = await setup();
    await db.remove(db.tables.baselines, "bl-main");

    expect((await post(app, "f1/snapshots/sf1/approve")).status).toBe(409);
  });

  it("lets only the first of two builds on a branch approve the same story", async () => {
    const { app, db } = await setup();
    await db.insert(db.tables.builds, featureBuild("f2"));
    await db.insert(db.tables.snapshots, {
      id: "sf2",
      projectId: "p1",
      buildId: "f2",
      storyId: "a",
      storyName: "A",
      storyTitle: "T",
      viewportName: "desktop",
      screenshotPath: "shots/f1/a.png",
      status: "changed",
      baselineId: "bl-main",
      baselineVersion: T1,
      createdAt: T1,
      updatedAt: T1,
    });

    expect((await post(app, "f1/snapshots/sf1/approve")).status).toBe(200);
    expect((await post(app, "f2/snapshots/sf2/approve")).status).toBe(409);
  });

  it("answers htmx with a refresh on success and a redirect to the review page on conflict", async () => {
    const stale = await setup();
    await moveMainBaseline(stale.db);
    const conflict = await post(stale.app, "f1/snapshots/sf1/approve", true);
    expect(conflict.status).toBe(200);
    expect(conflict.headers.get("hx-redirect")).toBe(
      "/projects/test-project/builds/f1/diff?snapshot=sf1",
    );

    const fresh = await setup();
    const ok = await post(fresh.app, "f1/snapshots/sf1/approve", true);
    expect(ok.headers.get("hx-refresh")).toBe("true");
  });

  it("approve-all skips snapshots with a changed baseline and reports them", async () => {
    const { app, db } = await setup();
    await db.insert(db.tables.snapshots, {
      id: "sf-b",
      projectId: "p1",
      buildId: "f1",
      storyId: "b",
      storyName: "B",
      storyTitle: "T",
      viewportName: "desktop",
      screenshotPath: "shots/f1/a.png",
      status: "new",
      baselineId: null,
      baselineVersion: "none",
      createdAt: T1,
      updatedAt: T1,
    });
    await moveMainBaseline(db);

    const response = await post(app, "f1/approve-all");

    expect(await response.json()).toEqual({ ok: true, skipped: ["sf1"] });
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("changed");
    expect((await new SnapshotModel(db).get("sf-b"))?.status).toBe("approved");
  });

  it("approve-all with force approves everything", async () => {
    const { app, db } = await setup();
    await moveMainBaseline(db);

    const response = await post(app, "f1/approve-all?force=true");

    expect(await response.json()).toEqual({ ok: true, skipped: [] });
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("approved");
  });

  it("sets HX-Refresh on htmx reject", async () => {
    const { app } = await setup();
    const response = await post(app, "f1/snapshots/sf1/reject", true);
    expect(response.headers.get("hx-refresh")).toBe("true");
  });

  it.each(["approve", "reject"])(
    "swaps htmx to the next open snapshot after %s",
    async (action) => {
      const { app, db } = await setup();
      await db.insert(db.tables.snapshots, {
        id: "sf-next",
        projectId: "p1",
        buildId: "f1",
        storyId: "next",
        storyName: "Next",
        storyTitle: "T",
        viewportName: "desktop",
        screenshotPath: "shots/f1/a.png",
        status: "new",
        baselineId: null,
        baselineVersion: "none",
        createdAt: T1,
        updatedAt: T1,
      });

      const response = await post(
        app,
        `f1/snapshots/sf1/${action}`,
        true,
        "/projects/test-project/builds/f1/diff?snapshot=sf1",
      );

      // In place since #937: the next snapshot as HTML to swap in, its address pushed.
      expect(response.status).toBe(200);
      expect(response.headers.get("hx-push-url")).toBe(
        "/projects/test-project/builds/f1/diff?snapshot=sf-next",
      );
      expect(response.headers.get("hx-redirect")).toBeNull();
      expect(response.headers.get("hx-refresh")).toBeNull();
      expect(await response.text()).toMatch(/id="snapshot-heading"[^>]*>[^<]*Next/u);
    },
  );
});

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

/** A 4x4 solid-colour RGB PNG. */
function solidPng(rgb: [number, number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(4, 0);
  header.writeUInt32BE(4, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: 4 }, () => rgb).flat()),
  ]);
  const raw = Buffer.concat(Array.from({ length: 4 }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const GREEN: [number, number, number] = [0, 255, 0];
const BLUE: [number, number, number] = [0, 0, 255];

async function pngSetup() {
  const ctx = await setup();
  ctx.objects.set("baselines/main/a.png", solidPng(GREEN));
  ctx.objects.set("shots/f1/a.png", solidPng(GREEN));
  return ctx;
}

describe("re-diff after a baseline change", () => {
  it("clears a stale change once the baseline matches the screenshot, then rolls up the build", async () => {
    const { app, db } = await pngSetup();
    await moveMainBaseline(db);

    const response = await post(app, "f1/rediff");

    expect(await response.json()).toEqual({
      ok: true,
      rediffed: 1,
      statusChanged: 1,
      missingScreenshots: [],
    });
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("unchanged");
    expect((await db.get(db.tables.builds, "f1"))?.["status"]).toBe("approved");
  });

  it("only refreshes (no advance) when the decision comes from outside the review page", async () => {
    const { app, db } = await setup();
    await db.insert(db.tables.snapshots, {
      id: "sf-other",
      projectId: "p1",
      buildId: "f1",
      storyId: "other",
      storyName: "Other",
      storyTitle: "T",
      viewportName: "desktop",
      screenshotPath: "shots/f1/a.png",
      status: "new",
      baselineId: null,
      baselineVersion: "none",
      createdAt: T1,
      updatedAt: T1,
    });

    const response = await post(
      app,
      "f1/snapshots/sf1/approve",
      true,
      "/projects/test-project/builds",
    );

    expect(response.headers.get("hx-refresh")).toBe("true");
    expect(response.headers.get("hx-redirect")).toBeNull();
  });

  it("lets the reviewer approve again after re-diffing against the new baseline", async () => {
    const { app, db, objects } = await pngSetup();
    objects.set("baselines/main/a.png", solidPng(BLUE));
    await moveMainBaseline(db);
    expect((await post(app, "f1/snapshots/sf1/approve")).status).toBe(409);

    await post(app, "f1/rediff");

    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("changed");
    expect((await post(app, "f1/snapshots/sf1/approve")).status).toBe(200);
  });

  it("refuses default-branch builds and builds that have not finished capturing", async () => {
    const { app, db } = await pngSetup();
    await db.insert(db.tables.builds, {
      ...featureBuild("m1"),
      gitBranch: "main",
      isDefault: true,
    });
    await db.insert(db.tables.builds, { ...featureBuild("c1"), status: "failed" });

    expect((await post(app, "m1/rediff")).status).toBe(400);
    expect((await post(app, "c1/rediff")).status).toBe(409);
  });

  it("refreshes the page for htmx callers", async () => {
    const { app } = await pngSetup();
    const response = await post(app, "f1/rediff", true);
    expect(response.headers.get("hx-refresh")).toBe("true");
  });
});

async function page(app: ReturnType<typeof createShelfApp>, path: string): Promise<string> {
  const response = await app.request(path);
  expect(response.status).toBe(200);
  return await response.text();
}

const REVIEW = "/projects/test-project/builds/f1/diff?snapshot=sf1";

describe("review pages for changed baselines", () => {
  it("explains the stale diff, states recapture is manual, and offers re-diff and retry", async () => {
    const { app, db } = await setup();
    await moveMainBaseline(db);

    const body = await page(app, REVIEW);

    expect(body).toContain("Baseline changed since this build was captured");
    expect(body).toContain("Builds are not recaptured automatically");
    expect(body).toContain(`${BASE}/f1/rediff`);
    expect(body).toContain(`${BASE}/f1/retry`);
    expect(body).toContain("This diff is out of date");
  });

  it("swaps Approve for Approve anyway on a stale snapshot, without the keyboard shortcut", async () => {
    const { app, db } = await setup();
    await moveMainBaseline(db);

    const body = await page(app, REVIEW);

    expect(body).toContain("Approve anyway");
    expect(body).toContain(`${BASE}/f1/snapshots/sf1/approve?force=true`);
    expect(body).not.toContain(`data-approve="true"`);
  });

  it("shows the plain Approve and no notice when the baseline is current", async () => {
    const { app } = await setup();

    const body = await page(app, REVIEW);

    expect(body).not.toContain("Baseline changed since this build was captured");
    expect(body).not.toContain("Approve anyway");
    expect(body).toContain(`data-approve="true"`);
  });

  it("shows no notice for legacy snapshots without baseline tracking", async () => {
    const { app, db } = await setup({ baselineId: null, baselineVersion: null });
    await moveMainBaseline(db);

    expect(await page(app, REVIEW)).not.toContain("Baseline changed since this build");
  });

  it("clears the notice once the build is re-diffed", async () => {
    const { app, db, objects } = await setup();
    objects.set("baselines/main/a.png", solidPng(GREEN));
    objects.set("shots/f1/a.png", solidPng(GREEN));
    await moveMainBaseline(db);
    await post(app, "f1/rediff");

    expect(await page(app, REVIEW)).not.toContain("Baseline changed since this build");
  });

  it("surfaces the notice on the build page, with Re-diff in its details", async () => {
    const { app, db } = await setup();
    await moveMainBaseline(db);

    const body = await page(app, "/projects/test-project/builds/f1/diff");

    expect(body).toContain("Baseline changed since this build was captured");
    expect(body).toContain("Re-diff against current baselines");
  });

  it("never shows the notice on a default-branch build", async () => {
    const { app, db } = await setup();
    await db.update(db.tables.builds, "f1", { gitBranch: "main", isDefault: true });
    await moveMainBaseline(db);

    expect(await page(app, REVIEW)).not.toContain("Baseline changed since this build");
  });
});

async function countBaselineReads(extra: number): Promise<number> {
  const { app, db } = await setup();
  await Promise.all(
    Array.from({ length: extra }, async (_unused, i) => {
      await db.insert(db.tables.snapshots, {
        id: `sx${i}`,
        projectId: "p1",
        buildId: "f1",
        storyId: `story-${i}`,
        storyName: "X",
        storyTitle: "T",
        viewportName: "desktop",
        screenshotPath: `shots/f1/x${i}.png`,
        status: "new",
        createdAt: T1,
        updatedAt: T1,
      });
    }),
  );
  const list = db.list.bind(db);
  let reads = 0;
  db.list = (async (table: Parameters<typeof list>[0], ...rest: unknown[]) => {
    if (table === db.tables.baselines) reads += 1;
    return await (list as (...args: unknown[]) => Promise<unknown>)(table, ...rest);
  }) as typeof db.list;
  await page(app, REVIEW);
  return reads;
}

describe("review page baseline reads", () => {
  it("reads baselines a constant number of times, not once per snapshot", async () => {
    const few = await countBaselineReads(1);
    const many = await countBaselineReads(12);
    expect(many).toBe(few);
  });
});

describe("snapshot image caching", () => {
  it("keeps a snapshot's screenshot for a day and the rewritable diff for an hour", async () => {
    const { app, db, objects } = await setup();
    objects.set("diffs/f1/a.png", Buffer.from("diff"));
    await db.update(db.tables.snapshots, "sf1", { diffPath: "diffs/f1/a.png" });

    const image = await app.request(`${BASE}/f1/snapshots/sf1/image`);
    expect(await image.text()).toBe("feature");
    expect(image.headers.get("cache-control")).toBe("private, max-age=86400, immutable");
    const diff = await app.request(`${BASE}/f1/snapshots/sf1/diff`);
    expect(diff.headers.get("cache-control")).toBe("private, max-age=3600");
  });
});

describe("secondary default-branch comparison", () => {
  it("shows the current main image separately and preserves the approval target", async () => {
    const { app, db, objects } = await setup({ baselineId: "bl-feature", baselineVersion: T1 });
    await db.insert(db.tables.baselines, {
      id: "bl-feature",
      projectId: "p1",
      storyId: "a",
      viewportName: "desktop",
      branch: "feature/x",
      snapshotId: null,
      screenshotPath: "feature-base.png",
      createdAt: T1,
      updatedAt: T1,
    });
    objects.set("feature-base.png", Buffer.from("feature-base"));
    const response = await app.request("/projects/test-project/builds/f1/diff?snapshot=sf1");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Compare with current default branch");
    const url = `${BASE}/f1/snapshots/sf1/baseline?reference=default&id=bl-main&version=${encodeURIComponent(T1)}`;
    const image = await app.request(url);
    expect(await image.text()).toBe("main-v1");
    expect(image.headers.get("cache-control")).toBe("private, no-store");
    expect((await post(app, "f1/snapshots/sf1/approve")).status).toBe(200);
    const feature = await new BaselineModel(db).getFor("p1", "a", "desktop", "feature/x");
    expect(feature?.snapshotId).toBe("sf1");
    expect((await new BaselineModel(db).getFor("p1", "a", "desktop", "main"))?.snapshotId).toBe(
      "s0",
    );
  });

  it("rejects an old default-baseline URL after main advances", async () => {
    const { app, db } = await setup({ baselineId: "bl-main", baselineVersion: T1 });
    await moveMainBaseline(db);
    const response = await app.request("/projects/test-project/builds/f1/diff?snapshot=sf1");
    expect(await response.text()).toContain("Compare with current default branch");
    const old = `${BASE}/f1/snapshots/sf1/baseline?reference=default&id=bl-main&version=${encodeURIComponent(T1)}`;
    expect((await app.request(old)).status).toBe(404);
    expect((await post(app, "f1/snapshots/sf1/approve")).status).toBe(409);
  });

  it("explains a missing current default image", async () => {
    const { app, db, objects } = await setup({ baselineId: null, baselineVersion: "none" });
    objects.delete("baselines/main/a.png");
    const response = await app.request("/projects/test-project/builds/f1/diff?snapshot=sf1");
    const html = await response.text();
    expect(html).toContain("No baseline at capture");
    expect(html).toContain("current default-branch baseline image is unavailable");
    expect((await new SnapshotModel(db).get("sf1"))?.status).toBe("changed");
  });
});

describe("per-snapshot baseline presentation", () => {
  it.each(["approved", "new", "rejected"])(
    "reports no original baseline for a first %s snapshot",
    async (status) => {
      const { app, db } = await setup({ baselineId: null, baselineVersion: "none" });
      await db.update(db.tables.snapshots, "sf1", { status });
      const response = await app.request("/projects/test-project/builds/f1/diff?snapshot=sf1");
      const html = await response.text();
      expect(html).toContain("No baseline at capture");
      expect(html).not.toContain('alt="Baseline for T / A"');
    },
  );
  it("labels sources per selected snapshot in a mixed build", async () => {
    const { app, db, objects } = await setup();
    await db.insert(db.tables.baselines, {
      id: "bl-feature",
      projectId: "p1",
      storyId: "b",
      viewportName: "desktop",
      branch: "feature/x",
      snapshotId: null,
      screenshotPath: "feature.png",
      createdAt: T1,
      updatedAt: T1,
    });
    objects.set("feature.png", Buffer.from("feature"));
    await db.insert(db.tables.snapshots, {
      id: "sf2",
      projectId: "p1",
      buildId: "f1",
      storyId: "b",
      storyName: "B",
      storyTitle: "T",
      viewportName: "desktop",
      screenshotPath: "shots/f1/a.png",
      status: "changed",
      baselineId: "bl-feature",
      baselineVersion: T1,
      createdAt: T1,
      updatedAt: T1,
    });
    const main = await (
      await app.request("/projects/test-project/builds/f1/diff?snapshot=sf1")
    ).text();
    const feature = await (
      await app.request("/projects/test-project/builds/f1/diff?snapshot=sf2")
    ).text();
    expect(main).toContain("vs main ·");
    expect(feature).toContain("vs feature/x, accepted on this branch");
    expect(feature).toContain("reference build unknown");
  });
});

describe("missing primary baseline image", () => {
  it("does not describe an existing baseline as a new story", async () => {
    const { app, objects } = await setup();
    objects.delete("baselines/main/a.png");
    const html = await (
      await app.request("/projects/test-project/builds/f1/diff?snapshot=sf1")
    ).text();
    expect(html).toContain("The original baseline image is unavailable.");
    expect(html).not.toContain("New story — no baseline yet");
  });
});

describe("inherited baseline origin", () => {
  it("shows the rendering build when real baseline and snapshot records prove the chain", async () => {
    const { app, db } = await setup();
    await db.insert(db.tables.builds, {
      ...featureBuild("original"),
      gitSha: "abcdef123456",
      gitBranch: "main",
    });
    await db.insert(db.tables.builds, featureBuild("reuse"));
    const identity = {
      projectId: "p1",
      storyId: "a",
      storyName: "A",
      storyTitle: "T",
      viewportName: "desktop",
      browser: "chromium",
      screenshotPath: "baselines/main/a.png",
      status: "unchanged",
      createdAt: T1,
      updatedAt: T1,
    };
    await db.insert(db.tables.snapshots, {
      ...identity,
      id: "rendered",
      buildId: "original",
      inherited: false,
    });
    await db.insert(db.tables.baselines, {
      ...identity,
      id: "parent",
      snapshotId: "rendered",
      branch: "older",
    });
    await db.insert(db.tables.snapshots, {
      ...identity,
      id: "inherited",
      buildId: "reuse",
      inherited: true,
      baselineId: "parent",
      baselineVersion: T1,
    });
    await db.update(db.tables.baselines, "bl-main", { snapshotId: "inherited" });
    const html = await (
      await app.request("/projects/test-project/builds/f1/diff?snapshot=sf1")
    ).text();
    expect(html).toContain('href="/projects/test-project/builds/original/diff"');
    expect(html).toContain(">abcdef1</a>");
  });
});

describe("frozen comparison history", () => {
  it("serves the original image and branch after the active baseline is removed", async () => {
    const { app, db, objects } = await setup();
    const path = "p1/builds/f1/comparisons/01ARZ3NDEKTSV4RRFFQ69G5FAV.png";
    objects.set(path, Buffer.from("original"));
    await db.update(db.tables.snapshots, "sf1", {
      comparisonImagePath: path,
      comparisonMetadata: JSON.stringify({
        version: 1,
        baselineId: "bl-main",
        baselineVersion: T1,
        branch: "main",
        defaultBranch: true,
        sourceBuildId: null,
        sourceSnapshotId: null,
        imageSha256: "0682c5f2076f099c34cfdd15a9e063849ed437a49677e6fcc5b4198c76575be5",
        baselineFingerprint: null,
        captureFingerprint: null,
        mode: null,
        target: "chromium",
        width: 1280,
        height: 720,
      }),
    });
    await db.remove(db.tables.baselines, "bl-main");
    const response = await app.request(`${BASE}/f1/snapshots/sf1/baseline`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("original");
    const html = await (
      await app.request("/projects/test-project/builds/f1/diff?snapshot=sf1")
    ).text();
    expect(html).toContain("vs main ·");
    expect(html).toContain('alt="Baseline for T / A"');
    expect((await post(app, "f1/snapshots/sf1/approve")).status).toBe(409);
    for (const unsafePath of [
      "p2/builds/f1/comparisons/01ARZ3NDEKTSV4RRFFQ69G5FAV.png",
      "p1/builds/other/comparisons/01ARZ3NDEKTSV4RRFFQ69G5FAV.png",
    ]) {
      objects.set(unsafePath, Buffer.from("original"));
      // oxlint-disable-next-line eslint/no-await-in-loop -- exercise each access-control boundary
      await db.update(db.tables.snapshots, "sf1", { comparisonImagePath: unsafePath });
      // oxlint-disable-next-line eslint/no-await-in-loop -- each request observes the preceding update
      expect((await app.request(`${BASE}/f1/snapshots/sf1/baseline`)).status).toBe(404);
    }
    await db.update(db.tables.snapshots, "sf1", { comparisonImagePath: path });
    objects.set(path, Buffer.from("replaced"));
    expect((await app.request(`${BASE}/f1/snapshots/sf1/baseline`)).status).toBe(404);
  });
});
