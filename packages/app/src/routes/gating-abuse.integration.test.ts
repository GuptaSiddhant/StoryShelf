/**
 * Getting past a route-class gate (ADR 0006 decision 8, ADR 0013 decision 10). `gating.integration`
 * proves each `testing` and `review` route answers the gate's 404; this file attacks that gate: with
 * more authority than an anonymous caller, with another spelling of the path, with another method. The
 * answer is always 404, never a 403 that would confirm the route exists.
 */
import { MemberModel } from "@storyshelf/core/models";
import { createTestProject, makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import type { AuthUser } from "@storyshelf/core/types";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { getCsrfToken } from "../middleware/csrf.ts";
import { REVIEW_DISABLED_MESSAGE } from "../middleware/require-review.ts";
import { TESTING_DISABLED_MESSAGE } from "../middleware/require-testing.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { classOfRoute } from "./classification.ts";
import { listRegisteredRoutes } from "./enumerate.ts";

type App = ReturnType<typeof createShelfApp>;
type RoleName = "viewer" | "approver" | "admin";

const SECRET = "gating-abuse-secret-gating-abuse-secret";
const ADMIN_TOKEN = "gating-abuse-admin-token-of-at-least-32-characters";
const ORIGIN = "http://localhost";
const JSON_HEADERS = { origin: ORIGIN, "content-type": "application/json" };

const apps: App[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => await app.lifecycle.teardown()));
});

/** A hosting-only instance with sign-in on and one project, review off, `user` holding `role` on it. */
async function boot(user: AuthUser | null, role?: RoleName): Promise<App> {
  const { db } = makeDatabase();
  const project = await createTestProject(db, db.tables, { name: "web" });
  await db.update(db.tables.projects, project.id, { reviewEnabled: false });
  if (user !== null && role !== undefined) {
    await new MemberModel(db).set(project.id, user.id, role);
  }
  const app = createShelfApp({
    database: db,
    storage: makeStorage().storage,
    auth: stubAuth(user),
    logger: pino({ level: "silent" }),
    config: { secret: SECRET, adminToken: ADMIN_TOKEN, publicBaseUrl: ORIGIN },
  });
  apps.push(app);
  await app.lifecycle.setup();
  return app;
}

/** `METHOD path` of every registered route of `routeClass`, on the seeded project. */
function pathsOf(app: App, routeClass: string): { method: string; path: string }[] {
  return listRegisteredRoutes(app)
    .filter(({ method, path }) => classOfRoute(method, path) === routeClass)
    .map(({ method, path }) => ({
      method,
      path: path
        .replace(":slug", "web")
        .replaceAll(/:[A-Za-z]+/gu, "x")
        .replaceAll("*", "x"),
    }));
}

/** The routes of `routeClass` that did not answer 404 with `message`, as `METHOD path → status`. */
async function escapes(
  app: App,
  routeClass: string,
  message: string,
  headers: Record<string, string> = {},
): Promise<string[]> {
  const routes = pathsOf(app, routeClass);
  expect(routes.length).toBeGreaterThan(10);
  const answers = await Promise.all(
    routes.map(async ({ method, path }) => {
      const response = await app.request(`${ORIGIN}${path}`, {
        method,
        headers: { ...JSON_HEADERS, ...headers },
        ...(method === "GET" ? {} : { body: "{}" }),
      });
      const refused = response.status === 404 && (await response.text()).includes(message);
      return refused ? [] : [`${method} ${path} → ${String(response.status)}`];
    }),
  );
  return answers.flat();
}

const member: AuthUser = { id: "u1", email: "a@example.com", name: "Ada", role: "member" };
const siteAdmin: AuthUser = { ...member, id: "u2", role: "admin" };

describe("a testing route on a hosting-only instance", () => {
  it.each([
    ["a project admin", member, "admin", {}],
    ["a site admin", siteAdmin, undefined, {}],
    ["the bootstrap admin token", null, undefined, { authorization: `Bearer ${ADMIN_TOKEN}` }],
    ["a signed-in user of no project", member, undefined, {}],
  ] as const)("answers 404 for %s", async (_who, user, role, headers) => {
    const app = await boot(user, role);
    expect(await escapes(app, "testing", TESTING_DISABLED_MESSAGE, headers)).toEqual([]);
  });

  it.each([
    "/projects/web/jobs/",
    "/projects/web//jobs",
    "/projects/web/%6aobs",
    "/projects/web/x/../jobs",
    "/projects/web/x/%2e%2e/jobs",
    "/Projects/web/jobs",
    "/admin/%63apture",
    "/admin/jobs/",
    "/api/v1/projects/web/builds/x/%73napshots",
    "/api/v1/projects/web/builds/x/snapshots/",
    "/api/v1/projects/web/builds//snapshots",
    "/_s/x/index.html",
    "//_s/x/index.html",
  ])("is not reachable as %s", async (path) => {
    const app = await boot(siteAdmin);
    const response = await app.request(`${ORIGIN}${path}`);
    expect(response.status).toBe(404);
  });

  it.each([
    ["HEAD", "/projects/web/jobs", {}],
    ["GET", "/projects/web/jobs", { "hx-request": "true" }],
    ["POST", "/projects/web/settings/capture", { "x-http-method-override": "GET" }],
    ["GET", "/api/v1/projects/web/builds/x/snapshots", { "x-original-url": "/api/v1/health" }],
    ["GET", "/api/v1/projects/web/builds/x/snapshots", { "x-rewrite-url": "/api/v1/health" }],
  ])("answers 404 to %s %s with %o", async (method, path, headers) => {
    const app = await boot(siteAdmin);
    const response = await app.request(`${ORIGIN}${path}`, {
      method,
      headers: { ...JSON_HEADERS, ...headers },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    expect(response.status).toBe(404);
  });
});

describe("a review route of a project with review off", () => {
  it.each([
    ["a viewer", member, "viewer"],
    ["an approver", member, "approver"],
    ["a project admin", member, "admin"],
    ["a site admin", siteAdmin, undefined],
  ] as const)("answers 404, not 403, for %s", async (_who, user, role) => {
    const app = await boot(user, role);
    // Page forms are checked for a CSRF token first, so the session sends the one its pages carry.
    const session = { cookie: "storyshelf_session=s1", "x-csrf-token": getCsrfToken(SECRET, "s1") };
    expect(await escapes(app, "review", REVIEW_DISABLED_MESSAGE, session)).toEqual([]);
  });

  it("tells a signed-in user of no project nothing about the switch", async () => {
    const app = await boot(member);
    for (const slug of ["web", "no-such-project"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the two answers are compared in order
      const response = await app.request(`${ORIGIN}/api/v1/projects/${slug}/builds/x/reviews`);
      expect(response.status).toBe(404);
      // oxlint-disable-next-line eslint/no-await-in-loop -- same
      expect(await response.text()).not.toContain(REVIEW_DISABLED_MESSAGE);
    }
  });
});
