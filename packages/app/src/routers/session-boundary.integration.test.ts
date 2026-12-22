/**
 * The session and its cookie under attack, through the real auth engine on SQLite (threat model
 * 1.2, 1.8, 1.9, 2.3): fixation and rotation on sign-in, login CSRF on every sign-in path, a
 * bearer header beside a session cookie, another user's session id, and the session cookie's
 * name and flags in both hosting modes, including that a content host never gets it.
 */
import { createShelfAuth, type ShelfAuth } from "@storyshelf/auth";
import { MemberModel, ProjectModel, TokenModel } from "@storyshelf/core/models";
import { makeStorage } from "@storyshelf/core/test-helpers";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { getCsrfToken } from "../middleware/csrf.ts";
import { CROSS_SITE_WRITE_MESSAGE } from "../middleware/same-site-writes.ts";

const SECRET = "session-boundary-secret-session-boundary";
const BASE = "shelf.example.com";
const PORTAL = `https://${BASE}`;
const CONTENT = `https://01arz3ndektsv4rrffq69g5fav.${BASE}`;
const PASSWORD = "correct-horse-battery";
const silent = pino({ level: "silent" });

type Mode = "trusted" | "subdomain";

interface World {
  app: ReturnType<typeof createShelfApp>;
  shelf: ShelfAuth;
  db: ReturnType<typeof createSqliteDatabase>;
}

/** The real engine and app over `origin`, in `mode`, with two users: Ada (admin) and Bo (member). */
async function world(mode: Mode = "trusted", origin = PORTAL): Promise<World> {
  const db = createSqliteDatabase(":memory:");
  await db.lifecycle?.setup({ config: {}, logger: silent });
  const shelf = createShelfAuth({
    db,
    secret: SECRET,
    baseURL: origin,
    ...(mode === "subdomain" ? { hostSessionCookie: true } : {}),
  });
  const app = createShelfApp({
    database: db,
    storage: makeStorage().storage,
    auth: shelf.adapter,
    logger: silent,
    config: {
      secret: SECRET,
      publicBaseUrl: origin,
      ...(mode === "subdomain" ? { storybookHosting: { mode, baseDomain: BASE } } : {}),
    },
  });
  for (const [email, role] of [
    ["ada@example.com", "admin"],
    ["bo@example.com", "member"],
  ] as const) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- two users, in order
    const issued = await shelf.adapter.issueInvite({ email, name: email, role });
    // oxlint-disable-next-line eslint/no-await-in-loop -- same
    await shelf.adapter.acceptInvite({
      inviteId: issued.inviteId,
      token: issued.token,
      password: PASSWORD,
    });
  }
  return { app, shelf, db };
}

/** The `Set-Cookie` line that sets the session, if any. */
function sessionLine(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((line) => /^(?:__Host-|__Secure-)?storyshelf_session=[^;]/u.test(line));
}

/** `name=value` of the session cookie a response sets. */
function sessionPair(response: Response): string {
  return sessionLine(response)?.split(";")[0] ?? "";
}

/** The attributes of a `Set-Cookie` line, lower-cased, without the pair. */
function attributes(line: string): string[] {
  return line
    .split(";")
    .slice(1)
    .map((part) => part.trim().toLowerCase());
}

/** Sign in through the form, from the portal; `extra` adds headers (a planted cookie, say). */
async function signIn(
  { app }: World,
  email: string,
  origin = PORTAL,
  extra: Record<string, string> = {},
): Promise<Response> {
  const form = new FormData();
  form.set("email", email);
  form.set("password", PASSWORD);
  return await app.request(`${origin}/auth/engine/login`, {
    method: "POST",
    headers: { origin, ...extra },
    body: form,
  });
}

/** Whether `cookie` is a live session: the profile page opens instead of sending to sign-in. */
async function live({ app }: World, cookie: string, origin = PORTAL): Promise<boolean> {
  const response = await app.request(`${origin}/profile`, { headers: { cookie } });
  await response.body?.cancel();
  return response.status === 200;
}

/** The raw value of the session cookie in `name=value`, which the CSRF token is bound to. */
const valueOf = (pair: string): string => pair.slice(pair.indexOf("=") + 1);

describe("session fixation and rotation (threat model 1.2)", () => {
  it("issues a fresh session on sign-in, never one the request brought", async () => {
    const env = await world();
    const planted =
      "storyshelf_session=attacker-chosen-value; __Secure-storyshelf_session=attacker-chosen-value";
    const response = await signIn(env, "ada@example.com", PORTAL, { cookie: planted });
    expect(response.status).toBe(302);
    const pair = sessionPair(response);
    expect(pair).not.toContain("attacker-chosen-value");
    expect(await live(env, pair)).toBe(true);
    expect(await live(env, planted)).toBe(false);
  });

  it("issues a different session on every sign-in, and a signed-in user's cookie is replaced", async () => {
    const env = await world();
    const ada = sessionPair(await signIn(env, "ada@example.com"));
    const again = sessionPair(await signIn(env, "ada@example.com"));
    const bo = sessionPair(await signIn(env, "bo@example.com", PORTAL, { cookie: ada }));
    expect(new Set([ada, again, bo]).size).toBe(3);
    const me = await env.shelf.adapter.check(new Request(PORTAL, { headers: { cookie: bo } }));
    expect(me?.email).toBe("bo@example.com");
  });

  it("ends the session on sign-out, so a copied cookie is dead", async () => {
    const env = await world();
    const cookie = sessionPair(await signIn(env, "ada@example.com"));
    const out = await env.app.request(`${PORTAL}/auth/logout`, {
      method: "POST",
      headers: { cookie, origin: PORTAL, "x-csrf-token": getCsrfToken(SECRET, valueOf(cookie)) },
    });
    expect(out.status).toBeLessThan(400);
    expect(await live(env, cookie)).toBe(false);
  });

  it("refuses to revoke another user's session, which stays alive", async () => {
    const env = await world();
    const ada = sessionPair(await signIn(env, "ada@example.com"));
    const bo = sessionPair(await signIn(env, "bo@example.com"));
    const [target] = await env.shelf.adapter.listSessions(await userIdOf(env, bo));
    const form = new FormData();
    form.set("sessionId", target?.id ?? "");
    const response = await env.app.request(`${PORTAL}/profile/sessions/revoke`, {
      method: "POST",
      headers: { cookie: ada, origin: PORTAL, "x-csrf-token": getCsrfToken(SECRET, valueOf(ada)) },
      body: form,
    });
    expect(response.status).toBe(400);
    expect(await live(env, bo)).toBe(true);
  });
});

/** Every way to post credentials to sign in. */
const SIGN_INS = [
  {
    name: "the sign-in form",
    path: "/auth/engine/login",
    body: (): BodyInit => {
      const form = new FormData();
      form.set("email", "ada@example.com");
      form.set("password", PASSWORD);
      return form;
    },
    type: undefined,
  },
  {
    name: "the engine's email sign-in",
    path: "/api/auth/sign-in/email",
    body: (): BodyInit => JSON.stringify({ email: "ada@example.com", password: PASSWORD }),
    type: "application/json",
  },
] as const;

/** Where a forged sign-in comes from. */
const HOSTILE: readonly [string, Record<string, string>][] = [
  ["another site", { origin: "https://attacker.example", "sec-fetch-site": "cross-site" }],
  ["a content host of the same site", { origin: CONTENT, "sec-fetch-site": "same-site" }],
  ["a page that sends no Origin and no Sec-Fetch-Site", {}],
  ["an Origin of null", { origin: "null" }],
];

/** Every sign-in path from every hostile origin. */
function hostileSignIns() {
  return SIGN_INS.flatMap((entry) =>
    HOSTILE.map(([from, headers]) => ({
      name: entry.name,
      path: entry.path,
      body: entry.body,
      type: entry.type,
      from,
      headers,
    })),
  );
}

describe("login CSRF (threat model 1.8)", () => {
  it.each(SIGN_INS)("signs in through $name from the portal", async ({ path, body, type }) => {
    const env = await world();
    const response = await env.app.request(`${PORTAL}${path}`, {
      method: "POST",
      headers: { origin: PORTAL, ...(type ? { "content-type": type } : {}) },
      body: body(),
    });
    expect(response.status).toBeLessThan(400);
    expect(sessionLine(response)).toBeDefined();
  });

  it.each(hostileSignIns())(
    "refuses $name from $from, and sets no session",
    async ({ path, body, type, headers }) => {
      const env = await world();
      const response = await env.app.request(`${PORTAL}${path}`, {
        method: "POST",
        headers: { ...headers, ...(type ? { "content-type": type } : {}) },
        body: body(),
      });
      expect(response.status).toBe(403);
      expect(await response.text()).toContain(CROSS_SITE_WRITE_MESSAGE);
      expect(sessionLine(response)).toBeUndefined();
    },
  );
});

/** The id of the user a session cookie belongs to. */
async function userIdOf(env: World, cookie: string): Promise<string> {
  const user = await env.shelf.adapter.check(new Request(PORTAL, { headers: { cookie } }));
  return user?.id ?? "";
}

/** Ada signed in (a site admin), and a private project where Bo is a viewer with a token. */
async function adminBesideViewerToken(): Promise<
  World & { cookie: string; slug: string; viewerToken: string }
> {
  const env = await world();
  const cookie = sessionPair(await signIn(env, "ada@example.com"));
  const bo = await userIdOf(env, sessionPair(await signIn(env, "bo@example.com")));
  const project = await new ProjectModel(env.db).create({
    name: "Alpha",
    gitRepository: "acme/alpha",
  });
  await new MemberModel(env.db).set(project.id, bo, "viewer");
  const issued = await new TokenModel(env.db).issue(project.id, { name: "bo-ci", userId: bo });
  return { ...env, cookie, slug: project.slug, viewerToken: issued.value };
}

describe("a bearer header beside a session cookie (threat model 1.9)", () => {
  // An unknown token is refused outright; any other header leaves an anonymous caller, who cannot
  // see the private project.
  it.each([
    ["an unknown bearer token", "Bearer not-a-token", 401],
    ["a malformed header", "Bearer", 404],
    ["another scheme", "Basic YWRhOnBhc3M=", 404],
  ])("ignores the admin's cookie beside %s", async (_name, authorization, status) => {
    const env = await adminBesideViewerToken();
    const response = await env.app.request(`${PORTAL}/api/v1/projects/${env.slug}/tokens`, {
      headers: { cookie: env.cookie, authorization },
    });
    expect(response.status).toBe(status);
  });

  it("acts as the token's owner, a viewer, not as the admin whose cookie came along", async () => {
    const env = await adminBesideViewerToken();
    const headers = { cookie: env.cookie, authorization: `Bearer ${env.viewerToken}` };
    const read = await env.app.request(`${PORTAL}/api/v1/projects/${env.slug}`, { headers });
    expect(read.status).toBe(200);
    const admin = await env.app.request(`${PORTAL}/api/v1/projects/${env.slug}/tokens`, {
      headers,
    });
    expect(admin.status).toBe(403);
  });
});

describe("the session cookie's name and flags (threat model 2.3)", () => {
  it("is __Secure-, HttpOnly, Secure, SameSite=Lax and host-only over https in trusted mode", async () => {
    const env = await world("trusted");
    const line = sessionLine(await signIn(env, "ada@example.com")) ?? "";
    expect(line).toMatch(/^__Secure-storyshelf_session=/u);
    expect(attributes(line)).toEqual(
      expect.arrayContaining(["httponly", "secure", "samesite=lax", "path=/"]),
    );
    expect(attributes(line).some((part) => part.startsWith("domain="))).toBe(false);
  });

  it("is __Host-, HttpOnly, Secure, SameSite=Lax, Path=/ and host-only in subdomain mode", async () => {
    const env = await world("subdomain");
    const line = sessionLine(await signIn(env, "ada@example.com")) ?? "";
    expect(line).toMatch(/^__Host-storyshelf_session=/u);
    expect(attributes(line)).toEqual(
      expect.arrayContaining(["httponly", "secure", "samesite=lax", "path=/"]),
    );
    expect(attributes(line).some((part) => part.startsWith("domain="))).toBe(false);
  });

  it("is HttpOnly and SameSite=Lax over plain http for local development", async () => {
    const env = await world("trusted", "http://localhost:3000");
    const line = sessionLine(await signIn(env, "ada@example.com", "http://localhost:3000")) ?? "";
    expect(line).toMatch(/^storyshelf_session=/u);
    expect(attributes(line)).toEqual(
      expect.arrayContaining(["httponly", "samesite=lax", "path=/"]),
    );
  });

  it("is never accepted, set or cleared by a content host in subdomain mode", async () => {
    const env = await world("subdomain");
    const cookie = sessionPair(await signIn(env, "ada@example.com"));
    expect(await live(env, cookie)).toBe(true);
    for (const path of ["/profile", "/", "/auth/logout", "/api/v1/projects", "/index.html"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one path at a time keeps failures readable
      const response = await env.app.request(`${CONTENT}${path}`, {
        headers: { cookie, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" },
      });
      expect(response.status, path).not.toBe(200);
      expect(
        response.headers.getSetCookie().filter((line) => line.includes("storyshelf_session")),
        path,
      ).toEqual([]);
      // oxlint-disable-next-line eslint/no-await-in-loop -- same
      await response.body?.cancel();
    }
    // A write from the content host, carrying the portal cookie, is refused before any route.
    const write = await env.app.request(`${PORTAL}/api/v1/projects`, {
      method: "POST",
      headers: {
        cookie,
        origin: CONTENT,
        "sec-fetch-site": "same-site",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "From a content host" }),
    });
    expect(write.status).toBe(403);
  });
});
