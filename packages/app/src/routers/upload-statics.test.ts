import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import { BuildModel, CaptureJobModel } from "@storyshelf/core/models";
import { SCRATCH_DIRNAME } from "@storyshelf/core/publish";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { contentKey, storybookDir, storybookZipPath } from "@storyshelf/core/utils";
import AdmZip from "adm-zip";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShelfApp } from "../index.tsx";
import type * as JobQueueModule from "../job-queue.ts";
import { stubRunner } from "../test-runner.ts";

vi.mock("../job-queue.ts", async (original) => {
  const real = await original<typeof JobQueueModule>();
  return {
    ...real,
    // Enqueue and cancel as usual, but hand no job out: no consumer races the assertions.
    createJobQueue: (...args: Parameters<typeof real.createJobQueue>) => {
      const queue = real.createJobQueue(...args);
      return {
        ...queue,
        get: () => ({
          ...queue.get(),
          poll: async () => await new Promise<null>((resolve) => setTimeout(resolve, 100, null)),
        }),
      };
    },
  };
});

const silentLogger = pino({ level: "silent" });

function storybookZip(): Buffer {
  const zip = new AdmZip();
  zip.addFile("iframe.html", Buffer.from("<html><body>storybook</body></html>"));
  zip.addFile("index.json", Buffer.from(JSON.stringify({ v: 4, entries: {} })));
  return zip.toBuffer();
}

/** Build ids of the capture jobs queued on the app's database. */
async function queuedCaptures(db: DatabaseAdapter): Promise<string[]> {
  const rows = await db.list(db.tables.captureJobs);
  return rows.filter((row) => row["kind"] === "capture").map((row) => String(row["buildId"]));
}

async function uploadZip(
  app: ReturnType<typeof createShelfApp>,
  slug: string,
  zip: Buffer,
  contentLength?: string,
): Promise<{ buildId: string; status: number; body: string }> {
  const created = await app.request(`/api/v1/projects/${slug}/builds`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ gitSha: "1111111", gitBranch: "main" }),
  });
  expect(created.status).toBe(202);
  const { build, uploadUrl } = (await created.json()) as {
    build: { id: string };
    uploadUrl: string;
  };
  const headers: Record<string, string> = { "content-type": "application/zip" };
  if (contentLength !== undefined) {
    headers["content-length"] = contentLength;
  }
  const upload = await app.request(uploadUrl, {
    method: "PUT",
    headers,
    body: new Uint8Array(zip),
  });
  return { buildId: build.id, status: upload.status, body: await upload.text() };
}

/** Upload with a streamed body and no Content-Length, as a chunked upload arrives. */
async function uploadChunked(
  app: ReturnType<typeof createShelfApp>,
  slug: string,
  zip: Buffer,
): Promise<{ buildId: string; status: number }> {
  const created = await app.request(`/api/v1/projects/${slug}/builds`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ gitSha: "1111111", gitBranch: "main" }),
  });
  const { build, uploadUrl } = (await created.json()) as {
    build: { id: string };
    uploadUrl: string;
  };
  const half = Math.ceil(zip.length / 2);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(zip.subarray(0, half)));
      controller.enqueue(new Uint8Array(zip.subarray(half)));
      controller.close();
    },
  });
  const upload = await app.request(
    new Request(`http://localhost${uploadUrl}`, {
      method: "PUT",
      headers: { "content-type": "application/zip" },
      body,
      duplex: "half",
    } as RequestInit),
  );
  return { buildId: build.id, status: upload.status };
}

async function setupProject(
  app: ReturnType<typeof createShelfApp>,
): Promise<{ slug: string; id: string }> {
  const response = await app.request("/api/v1/projects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Statics" }),
  });
  expect(response.status).toBe(201);
  const project = (await response.json()) as { slug: string; id: string };
  return project;
}

let scratchDir: string;

beforeEach(async () => {
  scratchDir = await mkdtemp(join(tmpdir(), "storyshelf-upload-statics-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(scratchDir, { recursive: true, force: true });
});

/** Whether the build's manifest names `file` and its blob is in the content store. */
async function hasPublished(
  storage: StorageAdapter,
  projectId: string,
  buildId: string,
  file: string,
): Promise<boolean> {
  const manifestKey = `${storybookDir(projectId, buildId)}/manifest.json`;
  if (!(await storage.exists(manifestKey))) return false;
  const manifest = JSON.parse((await storage.read(manifestKey)).toString()) as Record<
    string,
    string
  >;
  const hash = manifest[file];
  return hash !== undefined && (await storage.exists(contentKey(hash)));
}

describe("upload inline statics", () => {
  it("persists statics inline for small zips", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: stubRunner() },
      config: { scratchDir, maxInlineUnzipSize: 1024 * 1024 },
    });
    const { slug, id: projectId } = await setupProject(app);
    const zip = storybookZip();
    const { buildId, status } = await uploadZip(app, slug, zip, String(zip.length));
    expect(status).toBe(202);
    expect(await queuedCaptures(db)).toContain(buildId);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(true);
    // Capture will run, so publishing leaves the status to it (no auto-accept).
    expect((await new BuildModel(db).get(buildId))?.status).toBe("pending");
    // The extracted scratch copy is removed once the statics are persisted.
    const left = await readdir(join(scratchDir, SCRATCH_DIRNAME, projectId, buildId)).catch(
      () => null,
    );
    expect(left).toBeNull();
  });

  it("queues capture only after inline publication finishes", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const reached = Promise.withResolvers<boolean>();
    const release = Promise.withResolvers<boolean>();
    const originalWrite = storage.write.bind(storage);
    storage.write = async (key, data) => {
      if (key.endsWith("/manifest.json")) {
        reached.resolve(true);
        await release.promise;
      }
      await originalWrite(key, data);
    };
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: stubRunner() },
      config: { scratchDir, maxInlineUnzipSize: 1024 * 1024 },
    });
    const { slug } = await setupProject(app);
    const upload = uploadZip(app, slug, storybookZip());
    try {
      await reached.promise;
      expect(await queuedCaptures(db)).toEqual([]);
    } finally {
      release.resolve(true);
    }
    const { buildId, status } = await upload;
    expect(status).toBe(202);
    expect(await queuedCaptures(db)).toContain(buildId);
  });

  it("defers large zips to capture", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: stubRunner() },
      config: { scratchDir, maxInlineUnzipSize: 10 },
    });
    const { slug, id: projectId } = await setupProject(app);
    const zip = storybookZip();
    const { buildId, status } = await uploadZip(app, slug, zip, String(zip.length));
    expect(status).toBe(202);
    expect(await queuedCaptures(db)).toContain(buildId);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(false);
  });

  it("extracts inline by default (50 MB) without any configuration", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir },
    });
    const { slug, id: projectId } = await setupProject(app);
    const zip = storybookZip();
    const { buildId, status } = await uploadZip(app, slug, zip, String(zip.length));
    expect(status).toBe(202);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(true);
  });

  it("counts the streamed bytes: a chunked upload without Content-Length is still extracted inline", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir },
    });
    const { slug, id: projectId } = await setupProject(app);
    const { buildId, status } = await uploadChunked(app, slug, storybookZip());
    expect(status).toBe(202);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(true);
  });

  it("sends a chunked upload over the inline limit to a publish job", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir, maxInlineUnzipSize: 10 },
    });
    const { slug, id: projectId } = await setupProject(app);
    const { buildId, status } = await uploadChunked(app, slug, storybookZip());
    expect(status).toBe(202);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(false);
    const jobs = await new CaptureJobModel(db).listForBuild(buildId);
    expect(jobs.map((job) => job.kind)).toEqual(["publish"]);
  });

  it("refuses an over-limit zip with 413 and the file-by-file pointer on a serverless host", async () => {
    vi.stubEnv("VERCEL", "1");
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir, maxInlineUnzipSize: 10 },
    });
    const { slug, id: projectId } = await setupProject(app);
    const zip = storybookZip();
    const { buildId, status, body } = await uploadZip(app, slug, zip, String(zip.length));
    expect(status).toBe(413);
    expect(body).toContain("/dedup");
    expect(body).toContain("/manifest");
    expect(await storage.exists(storybookZipPath(projectId, buildId))).toBe(false);
    expect(await new CaptureJobModel(db).listForBuild(buildId)).toEqual([]);
  });

  it("still extracts a small zip inline on a serverless host", async () => {
    vi.stubEnv("AWS_LAMBDA_FUNCTION_NAME", "fn");
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir },
    });
    const { slug, id: projectId } = await setupProject(app);
    const zip = storybookZip();
    const { buildId, status } = await uploadZip(app, slug, zip, String(zip.length));
    expect(status).toBe(202);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(true);
  });

  it("rejects an inline zip that breaks a cap without publishing", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir, maxZipEntries: 1 },
    });
    const { slug, id: projectId } = await setupProject(app);
    const { buildId, status } = await uploadZip(app, slug, storybookZip());
    expect(status).toBe(422);
    expect((await new BuildModel(db).get(buildId))?.status).toBe("failed");
    expect(await storage.exists(storybookZipPath(projectId, buildId))).toBe(false);
    expect(await storage.exists(`${storybookDir(projectId, buildId)}/manifest.json`)).toBe(false);
  });

  it("rejects an inline zip over maxUnzippedBytes with 422, like any other cap", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir, maxUnzippedBytes: 8 },
    });
    const { slug } = await setupProject(app);
    const { status, body } = await uploadZip(app, slug, storybookZip());
    expect(status).toBe(422);
    expect(body).not.toBe("");
  });

  it("answers an oversize transport with 413, apart from a rejected archive's 422", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir, maxUploadBytes: 64 },
    });
    const { slug } = await setupProject(app);
    const big = await uploadZip(app, slug, storybookZip());
    expect(big.status).toBe(413);
    const garbage = Buffer.from("not a zip");
    const small = await uploadZip(app, slug, garbage, String(garbage.length));
    expect(small.status).toBe(422);
  });

  it.each([
    ["corrupt", { maxInlineUnzipSize: 1024 * 1024 }, () => Buffer.from("definitely-not-a-zip")],
    ["over a cap", { maxInlineUnzipSize: 1024 * 1024, maxZipEntries: 1 }, () => storybookZip()],
  ])(
    "leaves no storage, content references or scratch files behind after a %s inline zip",
    async (_name, config, makeZip) => {
      const { db } = makeDatabase();
      const { storage, objects } = makeStorage();
      const app = createShelfApp({
        database: db,
        storage,
        logger: silentLogger,
        config: { scratchDir, ...config },
      });
      const { slug, id: projectId } = await setupProject(app);
      const zip = makeZip();
      const { buildId, status } = await uploadZip(app, slug, zip, String(zip.length));
      expect(status).toBe(422);
      expect([...objects.keys()].filter((key) => key.includes(buildId))).toEqual([]);
      expect([...objects.keys()].filter((key) => key.startsWith("content/"))).toEqual([]);
      expect(await db.list(db.tables.contentUses)).toEqual([]);
      const scratch = await readdir(join(scratchDir, SCRATCH_DIRNAME, projectId, buildId)).catch(
        () => null,
      );
      expect(scratch).toBeNull();
    },
  );

  it("never extracts inline when maxInlineUnzipSize is 0: the upload becomes a publish job", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { scratchDir, maxInlineUnzipSize: 0 },
    });
    const { slug, id: projectId } = await setupProject(app);
    const zip = storybookZip();
    const { buildId, status } = await uploadZip(app, slug, zip, String(zip.length));
    expect(status).toBe(202);
    const jobs = await new CaptureJobModel(db).listForBuild(buildId);
    expect(jobs.map((job) => job.kind)).toEqual(["publish"]);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(false);
  });

  it("defaults the scratch dir for inline extraction when none is configured", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: { maxInlineUnzipSize: 1024 * 1024 },
    });
    const { slug, id: projectId } = await setupProject(app);
    const zip = storybookZip();
    const { buildId, status } = await uploadZip(app, slug, zip, String(zip.length));
    expect(status).toBe(202);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(true);
  });

  it("fails the build when an inline zip is rejected, and refuses a corrected zip on it with 409", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: stubRunner() },
      config: { scratchDir, maxInlineUnzipSize: 1024 * 1024 },
    });
    const { slug, id: projectId } = await setupProject(app);
    const garbage = Buffer.from("definitely-not-a-zip");
    const { buildId, status, body } = await uploadZip(app, slug, garbage, String(garbage.length));
    expect(status).toBe(422);
    expect(body).toContain("Invalid Storybook zip");
    expect(await queuedCaptures(db)).not.toContain(buildId);
    expect(await storage.exists(storybookZipPath(projectId, buildId))).toBe(false);
    expect(await hasPublished(storage, projectId, buildId, "iframe.html")).toBe(false);
    expect((await new BuildModel(db).get(buildId))?.status).toBe("failed");

    const corrected = await app.request(`/api/v1/projects/${slug}/builds/${buildId}/zip`, {
      method: "PUT",
      headers: { "content-type": "application/zip" },
      body: new Uint8Array(storybookZip()),
    });
    expect(corrected.status).toBe(409);
    expect(await queuedCaptures(db)).not.toContain(buildId);
    expect(await storage.exists(storybookZipPath(projectId, buildId))).toBe(false);

    const fresh = await uploadZip(app, slug, storybookZip());
    expect(fresh.status).toBe(202);
    expect(fresh.buildId).not.toBe(buildId);
  });
});
