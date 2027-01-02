import { createShelfAuth } from "@storyshelf/auth";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import type { AuthUser } from "@storyshelf/core/types";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { pino } from "pino";
import { afterAll, describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { ROUTE_LIMITS } from "../middleware/body-limit.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { stubRunner } from "../test-runner.ts";
import { listRegisteredRoutes } from "./enumerate.ts";
import { WRITE_METHODS } from "./write-protection.ts";

const ADMIN: AuthUser = { id: "admin_1", email: "a@example.com", name: "A", role: "admin" };
/** Past every limit the app sets. */
const HUGE = String(10 * 1024 * 1024 * 1024);

/** Boots with auth and testing, so every write route registers. */
function boot(): ReturnType<typeof createShelfApp> {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  return createShelfApp({
    database: db,
    storage,
    auth: stubAuth(ADMIN),
    testing: { runner: stubRunner() },
  });
}

const app = boot();
afterAll(async () => {
  await app.lifecycle.teardown();
});

const writes = listRegisteredRoutes(app).filter(
  (route) => WRITE_METHODS.has(route.method) || route.method === "ALL",
);

const send = async (method: string, path: string): Promise<Response> =>
  await app.request(path.replaceAll(/:[A-Za-z]+/gu, "x").replaceAll("*", "x"), {
    method,
    headers: { "content-length": HUGE, "content-type": "application/x-www-form-urlencoded" },
    body: "a=b",
  });

describe("request body limit on the registered routes", () => {
  it("covers every write route that does not limit its own body", async () => {
    expect(writes.length).toBeGreaterThan(50);
    const escaped: string[] = [];
    for (const route of writes) {
      const key = `${route.method} ${route.path}`;
      if (ROUTE_LIMITS[key] === "own") continue;
      // oxlint-disable-next-line no-await-in-loop -- one request at a time keeps the report readable
      const answer = await send(route.method === "ALL" ? "POST" : route.method, route.path);
      if (answer.status !== 413) escaped.push(`${key} -> ${answer.status}`);
    }
    expect(escaped).toEqual([]);
  });

  it("names only routes that exist", () => {
    const registered = new Set(writes.map((route) => `${route.method} ${route.path}`));
    expect(Object.keys(ROUTE_LIMITS).filter((key) => !registered.has(key))).toEqual([]);
  });

  it("limits a path that matches no route", async () => {
    expect((await send("POST", "/nowhere")).status).toBe(413);
  });

  it("answers the API in its error envelope, with the security headers", async () => {
    const answer = await send("POST", "/api/v1/projects");
    await expect(answer.json()).resolves.toEqual({
      error: { message: "Request body too large" },
    });
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.headers.get("x-request-id")).toBeTruthy();
  });

  it.each([
    ["a sign-in form", "/auth/engine/login", "application/x-www-form-urlencoded", "a="],
    [
      "a page form behind its token check",
      "/projects/new",
      "application/x-www-form-urlencoded",
      "a=",
    ],
    ["a multipart form", "/auth/invites/accept", "multipart/form-data; boundary=x", "--x"],
    ["a JSON call", "/api/v1/projects", "application/json", '{"name":"'],
  ])("refuses %s that names no length and runs past it", async (_name, path, type, start) => {
    const body = new Blob([start, "a".repeat(2 * 1024 * 1024)]).stream();
    const answer = await app.request(path, {
      method: "POST",
      headers: { "content-type": type, origin: "http://localhost" },
      body,
      duplex: "half",
    } as RequestInit);
    expect(answer.status).toBe(413);
  });
});

/** A sign-in to an app with the real engine, which re-reads the request it is handed. */
async function signIn(padding: number): Promise<number> {
  const db = createSqliteDatabase(":memory:");
  const logger = pino({ level: "silent" });
  await db.lifecycle?.setup({ config: {}, logger });
  const auth = createShelfAuth({
    db,
    secret: "body-limit-secret-that-is-long-enough-1234",
    baseURL: "http://localhost:3000",
  });
  const engineApp = createShelfApp({
    database: db,
    storage: makeStorage().storage,
    auth: auth.adapter,
    config: { publicBaseUrl: "http://localhost:3000" },
    logger,
  });
  const body = JSON.stringify({ email: "a@example.com", password: "p".repeat(padding) });
  const answer = await engineApp.request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:3000" },
    body: new Blob([body]).stream(),
    duplex: "half",
  } as RequestInit);
  await engineApp.lifecycle.teardown();
  return answer.status;
}

describe("request body limit on the auth engine's routes", () => {
  it("still hands the engine a body under the limit", async () => {
    await expect(signIn(12)).resolves.toBe(401);
  });

  it("refuses one over it", async () => {
    await expect(signIn(2 * 1024 * 1024)).resolves.toBe(413);
  });
});
