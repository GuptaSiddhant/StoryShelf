import { BuildModel, LabelModel, PackageUsageModel } from "@storyshelf/core/models";
import type { Build } from "@storyshelf/core/schema";
import type { Project } from "@storyshelf/core/schema";
import { BUILD_ROW_DEFAULTS } from "@storyshelf/core/test-helpers";
import { PROJECT_ROW_DEFAULTS } from "@storyshelf/core/test-helpers";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { contentKey, storybookZipPath } from "@storyshelf/core/utils";
import AdmZip from "adm-zip";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubRunner } from "../test-runner.ts";
const silentLogger = pino({ level: "silent" });

const makeBuild = (id: string, gitBranch = "main"): Build => ({
  ...BUILD_ROW_DEFAULTS,
  id,
  projectId: "p1",
  gitSha: `sha-${id}`,
  gitBranch,
  isDefault: gitBranch === "main",
  authorEmail: null,
  authorName: null,
  message: null,
  public: false,
  status: "approved",
  snapshotCount: 0,
  affectedOnly: true,
  baselineSha: null,
  changedFiles: null,
  affectedImportPaths: null,
  changedCount: 0,
  approvedCount: 0,
  rejectedCount: 0,
  inheritedCount: 0,
  createdAt: `2026-01-0${id.at(-1)}T00:00:00.000Z`,
  updatedAt: `2026-01-0${id.at(-1)}T00:00:00.000Z`,
});

describe("build list label filter", () => {
  const project: Project = {
    ...PROJECT_ROW_DEFAULTS,
    id: "p1",
    name: "Test Project",
    slug: "test-project",
    gitRepository: null,
    gitDefaultBranch: "main",
    pixelThreshold: 0.1,
    maxDiffRatio: 0.01,
    publicBranchRegex: null,
    executePlay: false,
    playTimeoutMs: 10_000,
    storybookMeta: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("filters builds by label value", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    await db.insert(db.tables.projects, project);
    await db.insert(db.tables.builds, makeBuild("b1"));
    await db.insert(db.tables.builds, makeBuild("b2"));

    const labelModel = new LabelModel(db);
    await labelModel.attach("p1", "b1", "environment", "staging");
    await labelModel.attach("p1", "b2", "environment", "production");

    const app = createShelfApp({ database: db, storage, logger: silentLogger });
    const response = await app.request(
      "/api/v1/projects/test-project/builds?labelKey=environment&labelValue=staging",
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Build[];
    expect(body).toHaveLength(1);
    expect(body[0]?.id).toBe("b1");
  });

  it("returns empty when no build carries the label value", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    await db.insert(db.tables.projects, project);
    await db.insert(db.tables.builds, makeBuild("b1"));

    const app = createShelfApp({ database: db, storage, logger: silentLogger });
    const response = await app.request(
      "/api/v1/projects/test-project/builds?labelKey=environment&labelValue=missing",
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Build[];
    expect(body).toHaveLength(0);
  });

  it("combines label filter with branch filter", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    await db.insert(db.tables.projects, project);
    await db.insert(db.tables.builds, makeBuild("b1", "main"));
    await db.insert(db.tables.builds, makeBuild("b2", "feature/x"));

    const labelModel = new LabelModel(db);
    await labelModel.attach("p1", "b1", "environment", "staging");
    await labelModel.attach("p1", "b2", "environment", "staging");

    const app = createShelfApp({ database: db, storage, logger: silentLogger });
    const response = await app.request(
      "/api/v1/projects/test-project/builds?labelKey=environment&labelValue=staging&branch=feature/x",
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Build[];
    expect(body).toHaveLength(1);
    expect(body[0]?.id).toBe("b2");
  });

  it("does not filter when label params are absent", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    await db.insert(db.tables.projects, project);
    await db.insert(db.tables.builds, makeBuild("b1"));
    await db.insert(db.tables.builds, makeBuild("b2"));

    const app = createShelfApp({ database: db, storage, logger: silentLogger });
    const response = await app.request("/api/v1/projects/test-project/builds");

    expect(response.status).toBe(200);
    const body = (await response.json()) as Build[];
    expect(body).toHaveLength(2);
  });
});

describe("streaming build upload (JSON + PUT)", () => {
  const project: Project = {
    ...PROJECT_ROW_DEFAULTS,
    id: "p1",
    name: "Stream Project",
    slug: "stream-project",
    gitRepository: null,
    gitDefaultBranch: "main",
    pixelThreshold: 0.1,
    maxDiffRatio: 0.01,
    publicBranchRegex: null,
    executePlay: false,
    playTimeoutMs: 10_000,
    storybookMeta: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  interface CreatedBody {
    build: Build;
    uploadUrl: string;
    buildUrl: string;
    testing: boolean;
  }

  async function setupSeeded(): Promise<{
    db: ReturnType<typeof makeDatabase>["db"];
    storage: ReturnType<typeof makeStorage>["storage"];
    app: ReturnType<typeof createShelfApp>;
  }> {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    await db.insert(db.tables.projects, project);
    const app = createShelfApp({ database: db, storage, logger: silentLogger });
    return { db, storage, app };
  }

  const defaultPayload: Record<string, unknown> = {
    gitSha: "1111111",
    gitBranch: "main",
    message: "hello",
    labels: [{ key: "pr", value: "7" }],
  };

  async function createViaJson(
    app: ReturnType<typeof createShelfApp>,
    payload: Record<string, unknown>,
  ): Promise<CreatedBody> {
    const response = await app.request("/api/v1/projects/stream-project/builds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    expect(response.status).toBe(202);
    return (await response.json()) as CreatedBody;
  }

  it("creates a build via JSON with labels and no stored bytes yet", async () => {
    const { db, storage, app } = await setupSeeded();
    const created = await createViaJson(app, defaultPayload);

    expect(created.build.gitSha).toBe("1111111");
    expect(created.build.status).toBe("pending");
    // setupSeeded boots without `testing`: the response says no checks will run.
    expect(created.testing).toBe(false);
    expect(created.uploadUrl).toBe(
      `/api/v1/projects/stream-project/builds/${created.build.id}/zip`,
    );
    expect(created.buildUrl).toBe(`/projects/stream-project/builds/${created.build.id}/diff`);
    expect(await storage.exists(storybookZipPath("p1", created.build.id))).toBe(false);
    const labels = await new LabelModel(db).listForBuild(created.build.id);
    expect(labels.map((label) => `${label.typeKey}=${label.value}`)).toEqual(["pr=7"]);
  });

  it("streams the zip with PUT and stores byte-identical content", async () => {
    const { storage, app } = await setupSeeded();
    const created = await createViaJson(app, defaultPayload);
    const zip = new AdmZip();
    const file = Buffer.from("PK-zip-bytes-".repeat(5000));
    zip.addFile("iframe.html", file);
    const payload = zip.toBuffer();

    const response = await app.request(created.uploadUrl, {
      method: "PUT",
      headers: { "content-type": "application/zip" },
      body: new Uint8Array(payload),
    });

    expect(response.status).toBe(202);
    // The publish stored the file once and dropped the upload zip (#850).
    expect(await storage.read(contentKey(createHash("sha256").update(file).digest("hex")))).toEqual(
      file,
    );
    expect(await storage.exists(storybookZipPath("p1", created.build.id))).toBe(false);
  });

  it("streams a node Readable end to end", async () => {
    const { storage, app } = await setupSeeded();
    const created = await createViaJson(app, defaultPayload);
    const zip = new AdmZip();
    const file = Buffer.from("readable-bytes-".repeat(2000));
    zip.addFile("iframe.html", file);
    const payload = zip.toBuffer();

    const response = await app.request(created.uploadUrl, {
      method: "PUT",
      headers: { "content-type": "application/zip" },
      body: Readable.from([payload]) as unknown as BodyInit,
      duplex: "half",
    } as RequestInit);

    expect(response.status).toBe(202);
    // The publish stored the file once and dropped the upload zip (#850).
    expect(await storage.read(contentKey(createHash("sha256").update(file).digest("hex")))).toEqual(
      file,
    );
    expect(await storage.exists(storybookZipPath("p1", created.build.id))).toBe(false);
  });

  it("rejects JSON without sha with 400", async () => {
    const { app } = await setupSeeded();
    const response = await app.request("/api/v1/projects/stream-project/builds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ gitSha: "", gitBranch: "main" }),
    });
    expect(response.status).toBe(400);
  });

  it.each([
    ["`]@bob"],
    ["abc123"],
    ["a".repeat(65)],
    ["abc1234 "],
    ["local-"],
    ["local-`]@bob"],
    ["sha-1"],
  ])("rejects the commit id %j with 400", async (gitSha) => {
    const { app } = await setupSeeded();
    const response = await app.request("/api/v1/projects/stream-project/builds", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ gitSha, gitBranch: "main" }),
    });
    expect(response.status).toBe(400);
  });

  it.each([["abcdef0"], ["ABCDEF0123456789"], ["a".repeat(64)], ["local-0a1b2c3d4e5f"]])(
    "accepts the commit id %j",
    async (gitSha) => {
      const { app } = await setupSeeded();
      const response = await app.request("/api/v1/projects/stream-project/builds", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ gitSha, gitBranch: "main" }),
      });
      expect(response.status).toBe(202);
    },
  );

  it("rejects PUT for unknown builds with 404", async () => {
    const { app } = await setupSeeded();
    const response = await app.request("/api/v1/projects/stream-project/builds/nope/zip", {
      method: "PUT",
      headers: { "content-type": "application/zip" },
      body: Buffer.from("x"),
    });
    expect(response.status).toBe(404);
  });

  it("rejects oversize uploads with 413", async () => {
    const { db } = makeDatabase();
    const { storage: memStorage } = makeStorage();
    await db.insert(db.tables.projects, project);
    const app = createShelfApp({
      database: db,
      storage: memStorage,
      logger: silentLogger,
      config: { maxUploadBytes: 4 },
    });
    const created = await createViaJson(app, defaultPayload);
    const response = await app.request(created.uploadUrl, {
      method: "PUT",
      headers: { "content-type": "application/zip" },
      body: Buffer.from("way-too-long-payload"),
    });
    expect(response.status).toBe(413);
  });
});

async function createAffectedBuild(
  app: ReturnType<typeof createShelfApp>,
  gitSha: string,
): Promise<{ build: Build; uploadUrl: string; baselineSha: string | null; testing: boolean }> {
  const response = await app.request("/api/v1/projects/affected-project/builds", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ gitSha, gitBranch: "main" }),
  });
  expect(response.status).toBe(202);
  return (await response.json()) as {
    build: Build;
    uploadUrl: string;
    baselineSha: string | null;
    testing: boolean;
  };
}

describe("affected capture", () => {
  const project: Project = {
    ...PROJECT_ROW_DEFAULTS,
    id: "p1",
    name: "Affected Project",
    slug: "affected-project",
    gitRepository: null,
    gitDefaultBranch: "main",
    pixelThreshold: 0.1,
    maxDiffRatio: 0.01,
    publicBranchRegex: null,
    executePlay: false,
    playTimeoutMs: 10_000,
    storybookMeta: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  async function setupApp() {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    await db.insert(db.tables.projects, project);
    const app = createShelfApp({
      database: db,
      storage,
      testing: { runner: stubRunner() },
      logger: silentLogger,
    });
    return { db, app };
  }

  it("returns a null baseline for the first build on a branch", async () => {
    const { app } = await setupApp();
    const created = await createAffectedBuild(app, "1111111");
    expect(created.baselineSha).toBeNull();
    expect(created.build.affectedOnly).toBe(true);
    expect(created.testing).toBe(true);
  });

  it("returns the prior approved revision as baseline for the next build", async () => {
    const { app, db } = await setupApp();
    const first = await createAffectedBuild(app, "1111111");
    await new BuildModel(db).update(first.build.id, { status: "approved" });
    const second = await createAffectedBuild(app, "2222222");
    expect(second.baselineSha).toBe("1111111");
  });

  /** Create a build on `main` that ends in `status`, created at a fixed, increasing time. */
  async function earlier(
    ctx: Awaited<ReturnType<typeof setupApp>>,
    gitSha: string,
    status: Build["status"],
    day: number,
  ): Promise<void> {
    const created = await createAffectedBuild(ctx.app, gitSha);
    const stamp = `2026-02-0${String(day)}T00:00:00.000Z`;
    await ctx.db.update(ctx.db.tables.builds, created.build.id, { createdAt: stamp });
    await new BuildModel(ctx.db).update(created.build.id, { status });
  }

  describe("the baseline is a build whose outcome reached the baselines (#757)", () => {
    it.each(["reviewing", "cancelled", "failed", "rejected", "pending", "capturing"] as const)(
      "passes over a %s build for the newest approved one before it",
      async (status) => {
        const ctx = await setupApp();
        await earlier(ctx, "aaaaaaa", "approved", 1);
        await earlier(ctx, "bbbbbbb", status, 2);
        expect((await createAffectedBuild(ctx.app, "ccccccc")).baselineSha).toBe("aaaaaaa");
      },
    );

    it.each(["reviewing", "cancelled", "failed", "rejected"] as const)(
      "falls back to a full capture when the only earlier build is %s",
      async (status) => {
        const ctx = await setupApp();
        await earlier(ctx, "bbbbbbb", status, 1);
        expect((await createAffectedBuild(ctx.app, "ccccccc")).baselineSha).toBeNull();
      },
    );

    it("uses the newest approved build, and never the build's own sha", async () => {
      const ctx = await setupApp();
      await earlier(ctx, "ddddddd", "approved", 1);
      await earlier(ctx, "eeeeeee", "approved", 2);
      await earlier(ctx, "ccccccc", "approved", 3);
      expect((await createAffectedBuild(ctx.app, "ccccccc")).baselineSha).toBe("eeeeeee");
    });
  });

  it("records the affected computation for capture", async () => {
    const { db, app } = await setupApp();
    const created = await createAffectedBuild(app, "1111111");
    const response = await app.request(
      `/api/v1/projects/affected-project/builds/${created.build.id}/affected`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          baselineSha: null,
          changedFiles: ["src/a.tsx"],
          affectedImportPaths: ["src/a.stories.tsx"],
        }),
      },
    );
    expect(response.status).toBe(200);
    const updated = (await response.json()) as Build;
    expect(updated.affectedImportPaths).toBe(JSON.stringify(["src/a.stories.tsx"]));
    const stored = await new BuildModel(db).get(created.build.id);
    expect(stored?.changedFiles).toBe(JSON.stringify(["src/a.tsx"]));
  });

  it("records package usage and replaces it on re-report", async () => {
    const { db, app } = await setupApp();
    const created = await createAffectedBuild(app, "1111111");
    const post = async (usage: unknown[]) =>
      await app.request(`/api/v1/projects/affected-project/builds/${created.build.id}/usage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ usage }),
      });
    const row = {
      storyImportPath: "src/Card.stories.tsx",
      packageName: "@acme/ds",
      modulePath: "node_modules/@acme/ds/dist/Button.js",
      version: "2.4.0",
    };
    const first = await post([row, { ...row, packageName: "react", version: null }]);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ stored: 2 });
    await post([row]);
    const stored = await new PackageUsageModel(db).listForBuild(created.build.id);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ packageName: "@acme/ds", version: "2.4.0" });
  });

  it("rejects malformed usage and unknown builds", async () => {
    const { app } = await setupApp();
    const created = await createAffectedBuild(app, "1111111");
    const bad = await app.request(
      `/api/v1/projects/affected-project/builds/${created.build.id}/usage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ usage: [{ packageName: "x" }] }),
      },
    );
    expect(bad.status).toBe(400);
    const missing = await app.request("/api/v1/projects/affected-project/builds/nope/usage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ usage: [] }),
    });
    expect(missing.status).toBe(404);
  });
});
