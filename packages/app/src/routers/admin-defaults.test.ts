import { createShelfLogger } from "@storyshelf/core/logger";
import { ShelfDefaultsModel } from "@storyshelf/core/models";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubAuth } from "../stub-auth.ts";

const silent = createShelfLogger({ level: "silent" });

async function setup(role: "admin" | "member" | null = "admin", testing = false) {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const app = createShelfApp({
    database: db,
    storage,
    logger: silent,
    ...(testing ? { testing: {} } : {}),
    ...(role ? { auth: stubAuth({ id: "u1", email: "a@b.c", name: "A", role }) } : {}),
  } as never);
  await app.lifecycle.setup();
  return { app, db };
}

const put = (app: Awaited<ReturnType<typeof setup>>["app"], body: unknown) =>
  app.request("/api/v1/admin/defaults", {
    method: "PUT",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });

const create = (app: Awaited<ReturnType<typeof setup>>["app"], body: unknown) =>
  app.request("/api/v1/projects", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(body),
  });

describe("/api/v1/admin/defaults", () => {
  it("is shelf-admin only", async () => {
    const { app } = await setup("member");
    expect((await app.request("/api/v1/admin/defaults")).status).toBe(403);
    expect((await put(app, {})).status).toBe(403);
  });

  it("round-trips the document and records the acting user", async () => {
    const { app, db } = await setup();
    expect((await app.request("/api/v1/admin/defaults")).status).toBe(200);
    const res = await put(app, { pixelThreshold: 0.3, reviewApprovals: 2 });
    expect(res.status).toBe(200);
    expect(await (await app.request("/api/v1/admin/defaults")).json()).toEqual({
      pixelThreshold: 0.3,
      reviewApprovals: 2,
    });
    const row = (await db.get(db.tables.shelfDefaults, "default")) as { updatedBy: string } | null;
    expect(row?.updatedBy).toBe("u1");
  });

  it("refuses an invalid or unknown key, naming it", async () => {
    const { app } = await setup();
    const bad = await put(app, { reviewApprovals: "many" });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toContain("reviewApprovals");
    const unknown = await put(app, { nope: 1 });
    expect(unknown.status).toBe(400);
  });

  it("stores testing-only fields with testing off, and replaces the whole document", async () => {
    const { app } = await setup();
    expect((await put(app, { pixelThreshold: 0.3 })).status).toBe(200);
    expect((await put(app, { runTests: true })).status).toBe(200);
    expect(await (await app.request("/api/v1/admin/defaults")).json()).toEqual({ runTests: true });
  });
});

describe("create paths apply the shelf defaults", () => {
  it("copies a default, lets an explicit value win, and skips testing-only fields with testing off", async () => {
    const { app } = await setup();
    await put(app, { reviewApprovals: 3, requireVerifiedDefault: false, runTests: true });
    const first = (await (await create(app, { name: "One" })).json()) as Record<string, unknown>;
    expect(first["reviewApprovals"]).toBe(3);
    expect(first["requireVerifiedDefault"]).toBe(false);
    expect(first["runTests"]).toBe(false); // the column default, not the skipped shelf default
    const second = (await (
      await create(app, { name: "Two", reviewApprovals: 1 })
    ).json()) as Record<string, unknown>;
    expect(second["reviewApprovals"]).toBe(1);
  });

  it("ignores an invalid stored key", async () => {
    const { app, db } = await setup();
    await db.insert(db.tables.shelfDefaults, {
      id: "default",
      settings: JSON.stringify({ reviewApprovals: "x", reviewEnabled: false }),
      updatedAt: new Date().toISOString(),
      updatedBy: null,
    });
    const project = (await (await create(app, { name: "Three" })).json()) as Record<
      string,
      unknown
    >;
    expect(project["reviewEnabled"]).toBe(false);
    expect(project["reviewApprovals"]).toBe(1); // the column default
    expect(await new ShelfDefaultsModel(db).get()).toEqual({ reviewEnabled: false });
  });

  it("applies the defaults on the new-project form", async () => {
    const { app } = await setup();
    await put(app, { reviewApprovals: 2 });
    const page = await (await app.request("/projects/new")).text();
    const csrf = /name="csrf_token" value="(?<value>[^"]+)"/u.exec(page)?.[1] ?? "";
    const form = new FormData();
    form.set("name", "Form");
    form.set("csrf_token", csrf);
    const res = await app.request("/projects/new", {
      method: "POST",
      body: form,
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(res.status).toBeLessThan(400);
    const listed = (await (await app.request("/api/v1/projects")).json()) as Record<
      string,
      unknown
    >[];
    expect(listed.find((p) => p["name"] === "Form")?.["reviewApprovals"]).toBe(2);
  });
});
