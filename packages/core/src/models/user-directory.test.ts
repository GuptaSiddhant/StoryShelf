import { describe, expect, it } from "vitest";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { UserDirectoryModel } from "./user-directory.ts";

const NOW = new Date("2026-12-05T12:00:00.000Z");

async function seed() {
  const { db } = makeDatabase();
  const at = "2026-01-01T00:00:00.000Z";
  const user = async (id: string, extra: Record<string, unknown>) =>
    await db.insert(db.tables.users, {
      id,
      email: `${id}@example.com`,
      name: id,
      avatarUrl: null,
      role: "member",
      lastLoginAt: null,
      createdAt: at,
      passwordHash: "secret-hash",
      disabled: false,
      ...extra,
    } as never);
  await user("recent", { lastLoginAt: "2026-12-01T00:00:00.000Z", role: "admin" });
  await user("stale", { lastLoginAt: "2026-06-01T00:00:00.000Z" });
  await user("never", {});
  await user("off", { disabled: true, lastLoginAt: "2026-05-01T00:00:00.000Z" });
  const invite = async (id: string, userId: string, extra: Record<string, unknown>) =>
    await db.insert(db.tables.userInviteTokens, {
      id,
      userId,
      tokenHash: `hash-${id}`,
      expiresAt: "2026-12-10T00:00:00.000Z",
      usedAt: null,
      createdAt: at,
      ...extra,
    } as never);
  await invite("open", "never", {});
  await invite("used", "recent", { usedAt: at });
  await invite("expired", "stale", { expiresAt: "2026-11-01T00:00:00.000Z" });
  return { db, model: new UserDirectoryModel(db) };
}

describe("UserDirectoryModel", () => {
  it("lists users with the project count, and never a password hash", async () => {
    const { db, model } = await seed();
    await db.insert(db.tables.projects, { id: "p1" } as never).catch(() => undefined);
    await db.insert(db.tables.projectMembers, {
      id: "m1",
      projectId: "p1",
      userId: "recent",
      role: "viewer",
      source: "manual",
      createdAt: "2026-01-01T00:00:00.000Z",
    } as never);
    const page = await model.list({ filter: "all", page: 1, pageSize: 10 });
    expect(page.total).toBe(4);
    expect(page.users.find((u) => u.id === "recent")?.projectCount).toBe(1);
    expect(page.users.find((u) => u.id === "never")?.projectCount).toBe(0);
    expect(JSON.stringify(page)).not.toContain("secret-hash");
  });

  it("filters disabled and never-signed-in users and pages", async () => {
    const { model } = await seed();
    expect(
      (await model.list({ filter: "disabled", page: 1, pageSize: 10 })).users.map((u) => u.id),
    ).toEqual(["off"]);
    expect(
      (await model.list({ filter: "never", page: 1, pageSize: 10 })).users.map((u) => u.id),
    ).toEqual(["never"]);
    const second = await model.list({ filter: "all", page: 2, pageSize: 3 });
    expect(second.users).toHaveLength(1);
    expect(second.total).toBe(4);
  });

  it("lists only open invites, with the invitee's email", async () => {
    const { model } = await seed();
    const { total, rows } = await model.pendingInvites(NOW, 10);
    expect(total).toBe(1);
    expect(rows.map((r) => [r.id, r.email])).toEqual([["open", "never@example.com"]]);
  });

  it("counts users, open invites and users idle for 90 days (disabled and never-signed-in excluded)", async () => {
    const { model } = await seed();
    expect(await model.counts(NOW)).toEqual({ users: 4, pendingInvites: 1, inactive: 1 });
  });
});
