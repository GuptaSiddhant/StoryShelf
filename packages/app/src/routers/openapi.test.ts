import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import { stubTables } from "@storyshelf/core/test-helpers";
import { readFileSync } from "node:fs";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { packageVersion } from "../package-version.ts";

const silentLogger = pino({ level: "silent" });

const fail = async (): Promise<never> => {
  return await Promise.reject(new Error("not used in this test"));
};

function stubDatabase(): DatabaseAdapter {
  return {
    metadata: { name: "Stub DB", version: "0.0.0", kind: "stub", category: "database" },
    tables: stubTables(),
    insert: fail,
    update: fail,
    updateWhere: fail,
    get: fail,
    remove: fail,
    list: fail,
    count: fail,
    all: fail,
  };
}

function stubStorage(): StorageAdapter {
  return {
    metadata: { name: "Stub Storage", version: "0.0.0", kind: "stub", category: "storage" },
    read: fail,
    write: fail,
    delete: fail,
    exists: fail,
    list: fail,
    writeStream: fail,
    readStream: fail,
  };
}

function app(): ReturnType<typeof createShelfApp> {
  return createShelfApp({
    database: stubDatabase(),
    storage: stubStorage(),
    logger: silentLogger,
  });
}

interface OpenApiDocument {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, unknown>;
}

describe("OpenAPI spec", () => {
  it("serves a draft-valid OpenAPI v3 document at /api/v1/openapi.json", async () => {
    const response = await app().request("/api/v1/openapi.json");
    expect(response.status).toBe(200);
    const doc = (await response.json()) as OpenApiDocument;
    expect(doc.openapi).toBe("3.0.0");
    expect(doc.info.title).toBe("StoryShelf API");
    // The release version (`packageVersion()`), "0.0.0" from source: never a hand-typed number.
    expect(doc.info.version).toBe(packageVersion());
    expect(doc.paths["/api/v1/projects"]).toBeDefined();
    expect(doc.paths["/api/v1/projects/{slug}/builds"]).toBeDefined();
    expect(doc.paths["/api/v1/admin/purge"]).toBeDefined();
    expect(doc.paths["/api/v1/projects/{slug}/baselines/export"]).toHaveProperty("get");
    expect(doc.paths["/api/v1/projects/{slug}/baselines/import"]).toHaveProperty("post");
  });

  it("serves exactly the pinned OpenAPI document, byte for byte", async () => {
    // Pins every key, value and key order of what the API sends, so moving schemas between modules
    // cannot change what it publishes. The file is kept in the repo's formatting (the commit hook
    // requires it), so it is compared as the compact text the endpoint serves.
    // After a deliberate API change, regenerate it:
    //   nub ./scripts/generate-openapi.ts --out src/routers/openapi.snapshot.json && nub run fmt
    const pinned: unknown = JSON.parse(
      readFileSync(new URL("openapi.snapshot.json", import.meta.url), "utf8"),
    );
    const served = await (await app().request("/api/v1/openapi.json")).text();
    expect(JSON.parse(served)).toEqual(pinned);
    expect(served).toBe(JSON.stringify(pinned));
  });

  it("tags and summarises every operation so the API reference can group and label them", async () => {
    const doc = (await (await app().request("/api/v1/openapi.json")).json()) as {
      tags: { name: string; description: string }[];
      paths: Record<string, Record<string, { tags?: string[]; summary?: string }>>;
    };
    const declared = new Set(doc.tags.map((tag) => tag.name));
    expect(declared.size).toBeGreaterThanOrEqual(8);
    for (const tag of doc.tags) {
      expect(tag.description.length).toBeGreaterThan(10);
    }
    const untagged: string[] = [];
    for (const [path, operations] of Object.entries(doc.paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        const tags = operation.tags ?? [];
        // A summary is the label in the docs sidebar and Swagger; paths alone repeat per method.
        const hasSummary = (operation.summary ?? "").length > 3;
        if (tags.length === 0 || tags.some((tag) => !declared.has(tag)) || !hasSummary) {
          untagged.push(`${method.toUpperCase()} ${path}`);
        }
      }
    }
    expect(untagged).toEqual([]);
  });

  it("marks every operation with the class of its route", async () => {
    const doc = (await (await app().request("/api/v1/openapi.json")).json()) as {
      paths: Record<string, Record<string, { "x-storyshelf-class"?: string }>>;
    };
    const classOf = (path: string, method: string): string | undefined =>
      doc.paths[path]?.[method]?.["x-storyshelf-class"];
    expect(classOf("/api/v1/projects", "get")).toBe("hosting");
    expect(classOf("/api/v1/projects/{slug}/builds/{buildId}/snapshots", "get")).toBe("testing");
    expect(classOf("/api/v1/projects/{slug}/builds/{buildId}/reviews", "post")).toBe("review");
    expect(classOf("/api/v1/projects/{slug}/builds/{buildId}/changeset", "get")).toBe("review");
    expect(classOf("/api/v1/projects/{slug}/builds/{buildId}/comments", "get")).toBe("review");
    const unmarked = Object.entries(doc.paths).flatMap(([path, operations]) =>
      Object.entries(operations)
        .filter(([, operation]) => operation["x-storyshelf-class"] === undefined)
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );
    expect(unmarked).toEqual([]);
  });

  it("declares the shared Error schema on every error response", async () => {
    const doc = (await (await app().request("/api/v1/openapi.json")).json()) as {
      paths: Record<
        string,
        Record<
          string,
          {
            responses?: Record<
              string,
              { content?: Record<string, { schema?: { $ref?: string } }> }
            >;
          }
        >
      >;
    };
    const allowed = new Set(["#/components/schemas/Error", "#/components/schemas/BaselineChanged"]);
    const stray: string[] = [];
    const entries = Object.entries(doc.paths).flatMap(([path, operations]) =>
      Object.entries(operations).flatMap(([method, operation]) =>
        Object.entries(operation.responses ?? {}).map(([status, response]) => ({
          path,
          method,
          status,
          response,
        })),
      ),
    );
    for (const { path, method, status, response } of entries) {
      const refs = Object.values(response.content ?? {}).map((media) => media.schema?.$ref ?? "");
      if (/^[45]/u.test(status) && (refs.length !== 1 || !allowed.has(refs[0] ?? ""))) {
        stray.push(`${method.toUpperCase()} ${path} ${status}`);
      }
    }
    expect(stray).toEqual([]);
  });

  it("documents project paths with typed responses", async () => {
    const response = await app().request("/api/v1/openapi.json");
    const doc = (await response.json()) as OpenApiDocument;
    const paths = doc.paths as Record<
      string,
      { get?: { responses: Record<string, unknown> }; post?: unknown }
    >;
    expect(paths["/api/v1/projects"]?.get?.responses["200"]).toBeDefined();
    expect(paths["/api/v1/projects/{slug}"]?.get?.responses["200"]).toBeDefined();
  });

  it("serves an interactive docs page at /api/v1/docs", async () => {
    const response = await app().request("/api/v1/docs");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("/api/v1/openapi.json");
  });
});
