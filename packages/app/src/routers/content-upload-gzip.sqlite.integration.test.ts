import { createShelfLogger } from "@storyshelf/core/logger";
import { makeStorage } from "@storyshelf/core/test-helpers";
import { contentKey } from "@storyshelf/core/utils";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";

const STAMP = "2025-01-01T00:00:00.000Z";
const sha256 = (body: string | Buffer): string => createHash("sha256").update(body).digest("hex");
const TEXT = "export const story = 1;\n".repeat(500);
const BASE = "/api/v1/projects/p/builds/b";

interface Deployment {
  send: (parts: [name: string, body: Buffer | string][]) => Promise<Response>;
  post: (path: string, body: unknown) => Promise<Response>;
  stored: (hash: string) => Promise<Buffer | null>;
}

async function withDeployment(run: (ctx: Deployment) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "storyshelf-gzip-upload-"));
  const logger = createShelfLogger({ level: "silent" });
  const db = createSqliteDatabase(join(dir, "shelf.sqlite"));
  try {
    await db.lifecycle?.setup({ config: {}, logger });
    const { storage } = makeStorage();
    await db.insert(db.tables.projects, {
      id: "p",
      name: "P",
      slug: "p",
      gitDefaultBranch: "main",
      createdAt: STAMP,
      updatedAt: STAMP,
    });
    await db.insert(db.tables.builds, {
      id: "b",
      projectId: "p",
      gitSha: "b",
      gitBranch: "main",
      status: "pending",
      createdAt: STAMP,
      updatedAt: STAMP,
    });
    const app = createShelfApp({ database: db, storage, logger });
    await run({
      send: async (parts) => {
        const form = new FormData();
        for (const [name, body] of parts) {
          form.append(name, new Blob([new Uint8Array(Buffer.from(body))]));
        }
        return await app.request(`${BASE}/content`, { method: "POST", body: form });
      },
      post: async (path, body) =>
        await app.request(`${BASE}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      stored: async (hash) =>
        (await storage.exists(contentKey(hash))) ? await storage.read(contentKey(hash)) : null,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("gzip files in a content upload (#1735)", () => {
  it("announces gzip and stores the original bytes under the original hash", async () => {
    await withDeployment(async ({ send, post, stored }) => {
      const dedup = await post("/dedup", { hashes: [sha256(TEXT)] });
      expect(await dedup.json()).toEqual({ needed: [sha256(TEXT)], encodings: ["gzip"] });

      const answer = await send([[`gzip:${sha256(TEXT)}`, gzipSync(TEXT)]]);
      expect(answer.status).toBe(200);
      expect((await stored(sha256(TEXT)))?.toString()).toBe(TEXT);
      const manifest = await post("/manifest", {
        files: [{ rel: "a.js", hash: sha256(TEXT), size: TEXT.length }],
      });
      expect(manifest.status).toBe(200);
    });
  });

  it("takes plain and compressed files in one request, as an older CLI sends plain ones", async () => {
    await withDeployment(async ({ send, stored }) => {
      const answer = await send([
        [sha256("plain"), "plain"],
        [`gzip:${sha256(TEXT)}`, gzipSync(TEXT)],
      ]);
      expect(answer.status).toBe(200);
      expect((await stored(sha256("plain")))?.toString()).toBe("plain");
      expect(await stored(sha256(TEXT))).not.toBeNull();
    });
  });

  it.each([
    ["a hash mismatch", gzipSync("other bytes")],
    ["a truncated stream", gzipSync(TEXT).subarray(0, -12)],
    ["a body that is not gzip", Buffer.from(TEXT)],
  ])("refuses %s like a plain mismatch and stores nothing", async (_name, body) => {
    await withDeployment(async ({ send, stored }) => {
      const answer = await send([
        [sha256("plain"), "plain"],
        [`gzip:${sha256(TEXT)}`, body],
      ]);
      expect(answer.status).toBe(400);
      expect(await answer.text()).toContain("Content does not match its hash");
      expect(await stored(sha256("plain"))).toBeNull();
      expect(await stored(sha256(TEXT))).toBeNull();
    });
  });

  it("answers 413 and stores nothing when a small body expands past the limit", async () => {
    await withDeployment(async ({ send, stored }) => {
      const huge = Buffer.alloc(65 * 1024 * 1024);
      const bomb = gzipSync(huge);
      expect(bomb.length).toBeLessThan(100 * 1024);
      const answer = await send([
        [sha256("plain"), "plain"],
        [`gzip:${sha256(huge)}`, bomb],
      ]);
      expect(answer.status).toBe(413);
      expect(await answer.text()).toContain("Upload exceeds size limit");
      expect(await stored(sha256("plain"))).toBeNull();
      expect(await stored(sha256(huge))).toBeNull();
    });
  });

  it("counts the limit over the whole request", async () => {
    await withDeployment(async ({ send }) => {
      const parts = [1, 2].map((fill): [string, Buffer] => {
        const original = Buffer.alloc(33 * 1024 * 1024, fill);
        return [`gzip:${sha256(original)}`, gzipSync(original)];
      });
      expect((await send(parts)).status).toBe(413);
    });
  });
});
