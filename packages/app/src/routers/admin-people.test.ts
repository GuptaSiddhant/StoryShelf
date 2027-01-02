import { UserDirectoryModel } from "@storyshelf/core/models";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubAuth } from "../test-helpers/stub-auth.ts";

const silentLogger = pino({ level: "silent" });
const at = "2026-01-01T00:00:00.000Z";

async function boot(role: "admin" | "member" | null, auth = true) {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const app = createShelfApp({
    database: db,
    storage,
    logger: silentLogger,
    ...(auth
      ? { auth: stubAuth(role && { id: "u1", email: "ada@example.com", name: "Ada", role }) }
      : {}),
  });
  await app.lifecycle.setup();
  await db.insert(db.tables.users, {
    id: "u2",
    email: "grace@example.com",
    name: "Grace",
    avatarUrl: null,
    role: "member",
    lastLoginAt: null,
    createdAt: at,
    passwordHash: "scrypt-hash-value",
    disabled: true,
  } as never);
  return { app, db };
}

describe("GET /admin/people", () => {
  it("shows users and sign-in state to a site admin, never a hash", async () => {
    const { app } = await boot("admin");
    const res = await app.request("/admin/people");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("grace@example.com");
    expect(html).toContain("Disabled");
    expect(html).toContain("Never");
    expect(html).not.toContain("scrypt-hash-value");
    expect(html).toContain('href="/admin/invites/new"');
  });

  it("filters, and refuses a bad filter or page", async () => {
    const { app } = await boot("admin");
    expect(await (await app.request("/admin/people?filter=never")).text()).toContain("grace@");
    expect(await (await app.request("/admin/people?filter=disabled")).text()).toContain("grace@");
    expect((await app.request("/admin/people?filter=bogus")).status).toBe(400);
    expect((await app.request("/admin/people?page=0")).status).toBe(400);
  });

  it("refuses a member and an anonymous visitor, and is 404 while sign-in is off", async () => {
    const member = await boot("member");
    const denied = await member.app.request("/admin/people");
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toContain("grace@example.com");
    expect((await (await boot(null)).app.request("/admin/people")).status).toBe(302);
    expect((await (await boot("admin", false)).app.request("/admin/people")).status).toBe(404);
  });

  it("adds a People tile to the overview that reads counts only", async () => {
    const { app, db } = await boot("admin");
    const html = await (await app.request("/admin")).text();
    expect(html).toContain('href="/admin/people"');
    expect(html).not.toContain("grace@example.com");
    expect((await new UserDirectoryModel(db).counts(new Date())).users).toBe(1);
  });
});
