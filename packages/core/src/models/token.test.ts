import { describe, expect, it } from "vitest";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { sha256 } from "../utils/hash.ts";
import { TokenModel } from "./token.ts";

describe("TokenModel", () => {
  it("creates a token for a project", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const token = await model.create("p1", {
      name: "deploy-token",
      hash: "abc123def456",
      userId: "user_1",
    });
    expect(token.id).toBeDefined();
    expect(token.name).toBe("deploy-token");
    expect(token.hash).toBe("abc123def456");
  });

  it("gets a token by id", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const token = await model.create("p1", {
      name: "api-key",
      hash: "token-hash-xyz",
      userId: "user_1",
    });
    const fetched = await model.get("p1", token.id);
    expect(fetched?.id).toBe(token.id);
    expect(fetched?.name).toBe("api-key");
    expect(fetched?.hash).toBe("token-hash-xyz");
  });

  it("lists tokens for a project", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    await model.create("p1", { name: "token-1", hash: "hash-1" });
    await model.create("p1", { name: "token-2", hash: "hash-2" });
    const listed = await model.list("p1");
    expect(listed.length).toBe(2);
    expect(listed.map((t) => t.name)).toContain("token-1");
    expect(listed.map((t) => t.name)).toContain("token-2");
  });

  it("removes a token", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const token = await model.create("p1", { name: "temp-token", hash: "hash-temp" });
    expect(await model.remove("p1", token.id)).toBe(true);
    const listed = await model.list("p1");
    expect(listed.length).toBe(0);
  });

  it("removes only a token of the given project", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const token = await model.create("p2", { name: "other-token", hash: "hash-other" });
    expect(await model.remove("p1", token.id)).toBe(false);
    expect(await model.list("p2")).toHaveLength(1);
  });

  it("finds a token by hash", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const token = await model.create("p1", { name: "active-token", hash: "hash-active" });
    const found = await model.findByHash("hash-active");
    expect(found?.id).toBe(token.id);
  });

  it("stores a null userId when no owner is given", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const token = await model.create("p1", { name: "legacy-token", hash: "hash-legacy" });
    expect(token.userId).toBeNull();
  });

  it("issues a shelf_ token and stores only its hash", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const { token, value } = await model.issue("p1", { name: "ci", userId: "user_1" });
    expect(value.startsWith("shelf_")).toBe(true);
    expect(token.hash).toBe(sha256(value));
    expect(token.userId).toBe("user_1");
  });

  it("records last use at most once an hour", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const token = await model.create("p1", { name: "ci", hash: "h-touch" });
    const t0 = new Date("2026-01-15T12:00:00.000Z");
    expect(await model.touch(token, t0)).toBe(true);
    const first = await model.get("p1", token.id);
    expect(first?.lastUsedAt).toBe(t0.toISOString());
    const soon = new Date(t0.getTime() + 30 * 60_000);
    expect(await model.touch(first!, soon)).toBe(false);
    expect((await model.get("p1", token.id))?.lastUsedAt).toBe(t0.toISOString());
    const later = new Date(t0.getTime() + 61 * 60_000);
    expect(await model.touch(first!, later)).toBe(true);
    expect((await model.get("p1", token.id))?.lastUsedAt).toBe(later.toISOString());
  });

  it("does not overwrite a newer last use when the caller's token is stale", async () => {
    const { db } = makeDatabase();
    const model = new TokenModel(db, { tokens: db.tables.tokens });
    const token = await model.create("p1", { name: "ci", hash: "h-race" });
    const t0 = new Date("2026-01-15T12:00:00.000Z");
    await model.touch(token, t0);
    // `token` still says "never used": the guard must come from the database row.
    const soon = new Date(t0.getTime() + 10 * 60_000);
    expect(await model.touch(token, soon)).toBe(false);
    expect((await model.get("p1", token.id))?.lastUsedAt).toBe(t0.toISOString());
  });
});
