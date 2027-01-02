/**
 * Project API tokens and `SHELF_ADMIN_TOKEN` under attack (threat model 1.5, 1.6), through the real
 * app on SQLite: a token on another project's routes, a revoked token, a token whose owner lost the
 * role or the account, and the admin token sent anywhere but the one header that grants it.
 */
import { MemberModel, ProjectModel, TokenModel } from "@storyshelf/core/models";
import { makeStorage } from "@storyshelf/core/test-helpers";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { API_ROUTE_CLASSES } from "../routes/api-routes.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { stubRunner } from "../test-runner.ts";

const SECRET = "token-abuse-secret-token-abuse-secret";
const ADMIN_TOKEN = "admin-token-admin-token-admin-token";
const PORTAL = "https://shelf.example";
const NOW = "2026-01-01T00:00:00.000Z";
const USERS = [
  { id: "ada", role: "member" as const },
  { id: "bo", role: "member" as const },
];

/** Sessions never authenticate here: every caller is a bearer token or nobody. */
const auth = stubAuth(null);

/** Boot with two projects and Ada's token on Alpha; `adminToken` null leaves the admin token unset. */
async function boot(adminToken: string | null = ADMIN_TOKEN) {
  const db = createSqliteDatabase(":memory:");
  await db.lifecycle?.setup({ config: {}, logger: pino({ level: "silent" }) });
  await Promise.all(
    USERS.map(async ({ id, role }) => {
      await db.insert(db.tables.users, {
        id,
        role,
        email: `${id}@example.com`,
        name: id,
        avatarUrl: null,
        lastLoginAt: null,
        createdAt: NOW,
      });
    }),
  );
  const projects = new ProjectModel(db);
  const alpha = await projects.create({ name: "Alpha", gitRepository: "acme/alpha" });
  const bravo = await projects.create({ name: "Bravo", gitRepository: "acme/bravo" });
  const members = new MemberModel(db);
  await members.set(alpha.id, "ada", "admin");
  await members.set(bravo.id, "bo", "admin");
  const tokens = new TokenModel(db);
  const ada = await tokens.issue(alpha.id, { name: "alpha-ci", userId: "ada" });
  const app = createShelfApp({
    database: db,
    storage: makeStorage().storage,
    auth,
    testing: { runner: stubRunner() },
    config: {
      secret: SECRET,
      publicBaseUrl: PORTAL,
      ...(adminToken === null ? {} : { adminToken }),
    },
    logger: pino({ level: "silent" }),
  });
  return { app, db, alpha, bravo, adaToken: ada.value, adaTokenId: ada.token.id };
}

type Booted = Awaited<ReturnType<typeof boot>>;

let requests = 0;

/** A request from a fresh client address, so the `/api/v1` floor never answers for the route. */
async function send(booted: Booted, path: string, init: RequestInit = {}): Promise<Response> {
  requests += 1;
  const headers = new Headers(init.headers);
  headers.set("x-forwarded-for", `10.4.${Math.floor(requests / 250) % 250}.${requests % 250}`);
  return await booted.app.request(`${PORTAL}${path}`, { ...init, headers });
}

const bearer = (value: string): Record<string, string> => ({ authorization: `Bearer ${value}` });

/** Every project-scoped API route, with every parameter a placeholder. */
function projectApiRoutes(): { key: string; method: string; pattern: string }[] {
  return Object.keys(API_ROUTE_CLASSES)
    .filter((key) => key.includes("/projects/:slug"))
    .map((key) => {
      const [method = "GET", pattern = ""] = key.split(" ");
      return { key, method, pattern };
    });
}

describe("a project token on another project (threat model 1.5)", () => {
  it("is refused on every project-scoped API route of the other project", async () => {
    const booted = await boot();
    const routes = projectApiRoutes();
    expect(routes.length).toBeGreaterThan(70);
    const accepted: string[] = [];
    for (const { key, method, pattern } of routes) {
      const path = pattern
        .replace(":slug", booted.bravo.slug)
        .replaceAll(/:[a-zA-Z]+/gu, "x")
        .replaceAll("*", "x");
      const write = method !== "GET";
      // oxlint-disable-next-line eslint/no-await-in-loop -- one route at a time keeps failures readable
      const response = await send(booted, path, {
        method,
        headers: {
          ...bearer(booted.adaToken),
          ...(write ? { "content-type": "application/json" } : {}),
        },
        ...(write ? { body: "{}" } : {}),
      });
      // oxlint-disable-next-line eslint/no-await-in-loop -- same
      await response.body?.cancel();
      if (response.status < 400) {
        accepted.push(`${key} -> ${String(response.status)}`);
      }
    }
    expect(accepted).toEqual([]);
  });

  it("is refused as forbidden on the other project, and still works on its own", async () => {
    const booted = await boot();
    const other = await send(booted, `/api/v1/projects/${booted.bravo.slug}`, {
      headers: bearer(booted.adaToken),
    });
    expect(other.status).toBe(403);
    const own = await send(booted, `/api/v1/projects/${booted.alpha.slug}/tokens`, {
      headers: bearer(booted.adaToken),
    });
    expect(own.status).toBe(200);
  });

  it("never reaches a site-admin route", async () => {
    const booted = await boot();
    const reached = await Promise.all(
      Object.keys(API_ROUTE_CLASSES)
        .filter((key) => key.includes(" /api/v1/admin/"))
        .map(async (key) => {
          const [method = "GET", pattern = ""] = key.split(" ");
          const response = await send(booted, pattern.replaceAll(/:[a-zA-Z]+/gu, "x"), {
            method,
            headers: { ...bearer(booted.adaToken), "content-type": "application/json" },
            ...(method === "GET" ? {} : { body: "{}" }),
          });
          return response.status === 403 || response.status === 400 ? undefined : key;
        }),
    );
    expect(reached.filter((key) => key !== undefined)).toEqual([]);
  });
});

/** The status of Ada's token on an admin-only read of its own project. */
async function tokensOf(booted: Booted): Promise<number> {
  const response = await send(booted, `/api/v1/projects/${booted.alpha.slug}/tokens`, {
    headers: bearer(booted.adaToken),
  });
  return response.status;
}

describe("a project token after its grant ends (threat model 1.5)", () => {
  it("is refused once it is revoked", async () => {
    const booted = await boot();
    const revoked = await send(
      booted,
      `/api/v1/projects/${booted.alpha.slug}/tokens/${booted.adaTokenId}`,
      { method: "DELETE", headers: bearer(booted.adaToken) },
    );
    expect(revoked.status).toBe(204);
    expect(await tokensOf(booted)).toBe(401);
  });

  it("acts at its owner's current role once the owner is demoted", async () => {
    const booted = await boot();
    await new MemberModel(booted.db).set(booted.alpha.id, "ada", "viewer");
    expect(await tokensOf(booted)).toBe(403);
    const read = await send(booted, `/api/v1/projects/${booted.alpha.slug}`, {
      headers: bearer(booted.adaToken),
    });
    expect(read.status).toBe(200);
  });

  it("is refused once its owner leaves the project", async () => {
    const booted = await boot();
    await new MemberModel(booted.db).remove(booted.alpha.id, "ada");
    expect(await tokensOf(booted)).toBe(403);
    const read = await send(booted, `/api/v1/projects/${booted.alpha.slug}`, {
      headers: bearer(booted.adaToken),
    });
    expect(read.status).toBe(403);
  });

  it("is refused once its owner's account is gone", async () => {
    const booted = await boot();
    await booted.db.remove(booted.db.tables.users, "ada");
    // The account's tokens go with it, so the token is now unknown.
    expect(await tokensOf(booted)).toBe(401);
  });
});

describe("SHELF_ADMIN_TOKEN misuse (threat model 1.6)", () => {
  const ADMIN_READ = "/api/v1/admin/defaults";

  it("grants site admin only as an exact bearer token in the Authorization header", async () => {
    const booted = await boot();
    expect((await send(booted, ADMIN_READ, { headers: bearer(ADMIN_TOKEN) })).status).toBe(200);
  });

  it.each([
    ["a lower-case scheme", { authorization: `bearer ${ADMIN_TOKEN}` }],
    ["a different scheme", { authorization: `Token ${ADMIN_TOKEN}` }],
    ["a prefix of the token", bearer(ADMIN_TOKEN.slice(0, -1))],
    ["the token and more", bearer(`${ADMIN_TOKEN}x`)],
    ["surrounding spaces", bearer(` ${ADMIN_TOKEN} `)],
    ["a cookie", { cookie: `storyshelf_session=${ADMIN_TOKEN}` }],
    ["another header", { "x-admin-token": ADMIN_TOKEN }],
  ])("is not honored in %s", async (_name, headers) => {
    const booted = await boot();
    const response = await send(booted, ADMIN_READ, { headers });
    expect([401, 403]).toContain(response.status);
  });

  it("is not honored in the query string", async () => {
    const booted = await boot();
    const response = await send(booted, `${ADMIN_READ}?token=${ADMIN_TOKEN}`);
    expect(response.status).toBe(403);
  });

  it("matches nothing when it is not configured, not even an empty bearer token", async () => {
    const booted = await boot(null);
    for (const authorization of ["Bearer ", "Bearer undefined", "Bearer null"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- three headers, one at a time
      const response = await send(booted, ADMIN_READ, { headers: { authorization } });
      expect([401, 403], authorization).toContain(response.status);
    }
  });

  it("is not honored on a page: pages need a session", async () => {
    const booted = await boot();
    for (const path of ["/admin", "/admin/defaults", `/projects/${booted.alpha.slug}/settings`]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one page at a time
      const response = await send(booted, path, { headers: bearer(ADMIN_TOKEN) });
      expect(response.status, path).toBe(302);
      expect(response.headers.get("location"), path).toMatch(/^\/auth\/login/u);
    }
  });

  it("cannot be guessed past the /api/v1 floor from one address", async () => {
    const booted = await boot();
    const statuses: number[] = [];
    for (let guess = 0; guess < 110; guess += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the count is the point
      const response = await booted.app.request(`${PORTAL}${ADMIN_READ}`, {
        headers: { ...bearer(`guess-${String(guess)}`), "x-forwarded-for": "10.5.0.1" },
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 100).every((status) => status === 403)).toBe(true);
    expect(statuses.slice(100).every((status) => status === 429)).toBe(true);
  });
});
