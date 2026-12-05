import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { UserModel } from "@storyshelf/core/models";
import { ulid } from "@storyshelf/core/utils";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { baseAuthTables } from "./auth-tables.ts";
import { ENGINE_PROVIDER_ID, createShelfAuth, type ShelfAuth } from "./engine.ts";
import { githubPreset } from "./presets/index.ts";
import { samlPreset } from "./presets/sso.ts";

const AUTH_DDL = `
CREATE TABLE "user" (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, email_verified INTEGER NOT NULL DEFAULT 0, image TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE session (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, token TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, ip_address TEXT, user_agent TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE account (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, account_id TEXT NOT NULL, provider_id TEXT NOT NULL, access_token TEXT, refresh_token TEXT, id_token TEXT, access_token_expires_at TEXT, refresh_token_expires_at TEXT, scope TEXT, expires_at TEXT, password TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE verification (id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
`;

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const FAKE_ISSUER = "https://idp.example.com";

async function testEngine(
  oauth = false,
  social = false,
  passkeys = false,
  sso = false,
  extra: Partial<Parameters<typeof createShelfAuth>[0]> = {},
): Promise<{ db: DatabaseAdapter; shelf: ShelfAuth }> {
  const dir = mkdtempSync(join(tmpdir(), "storyshelf-auth-engine-"));
  dirs.push(dir);
  const seed = new DatabaseSync(join(dir, "test.db"));
  seed.exec(AUTH_DDL);
  seed.close();
  const db = createSqliteDatabase(join(dir, "test.db"));
  await db.lifecycle?.setup({ config: {}, logger: undefined as never });
  const shelf = createShelfAuth({
    db,
    secret: "spike-secret-that-is-long-enough-123456",
    baseURL: "http://localhost:3000",
    ...extra,
    ...(social ? { social: [githubPreset({ clientId: "shelf", clientSecret: "shh" })] } : {}),
    ...(passkeys ? { passkeys: {} } : {}),
    ...(sso
      ? {
          sso: {
            providers: [
              samlPreset({
                id: "acme-saml",
                label: "Acme",
                domain: "example.com",
                issuer: "http://localhost:3000",
                entryPoint: "https://idp.example.com/sso",
                cert: "RkFLRUNFUlQ=",
                entityID: "https://idp.example.com/metadata",
              }),
            ],
          },
        }
      : {}),
    ...(oauth
      ? {
          oauth: [
            {
              id: "keycloak",
              label: "Keycloak",
              clientId: "storyshelf",
              clientSecret: "shh",
              authorizationUrl: `${FAKE_ISSUER}/protocol/openid-connect/auth`,
              tokenUrl: `${FAKE_ISSUER}/protocol/openid-connect/token`,
              userInfoUrl: `${FAKE_ISSUER}/protocol/openid-connect/userinfo`,
              scopes: ["openid", "email", "profile"],
            },
          ],
        }
      : {}),
  });
  return { db, shelf };
}

const json = { "content-type": "application/json", origin: "http://localhost:3000" };

async function post(
  shelf: ShelfAuth,
  path: string,
  body: unknown,
  cookie?: string,
): Promise<Response> {
  return await shelf.auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: { ...json, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
}

function sessionCookie(res: Response): string {
  const header = res.headers.get("set-cookie") ?? "";
  return header.split(";")[0] ?? "";
}

async function get(shelf: ShelfAuth, path: string, cookie?: string): Promise<Response> {
  return await shelf.auth.handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      headers: { origin: "http://localhost:3000", ...(cookie ? { cookie } : {}) },
    }),
  );
}

function requestWithCookie(cookie: string): Request {
  return new Request("http://localhost:3000/", { headers: { cookie } });
}

async function passwordCookie(shelf: ShelfAuth, email: string, password: string): Promise<string> {
  const signin = await post(shelf, "/sign-in/email", { email, password });
  if (signin.status !== 200) {
    throw new Error(`signin ${signin.status}: ${await signin.text()}`);
  }
  return sessionCookie(signin);
}

/** Onboard a local user the supported way (public signup is disabled). */
async function inviteUser(shelf: ShelfAuth, email: string, name: string): Promise<void> {
  const issued = await shelf.adapter.issueInvite({ email, name, role: "member" });
  await shelf.adapter.acceptInvite({
    inviteId: issued.inviteId,
    token: issued.token,
    password: "hunter2hunter2",
  });
}

async function awaitMirror(db: DatabaseAdapter, id: string): Promise<void> {
  // Polling inherently awaits in sequence.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- poll loop must be sequential
    const row = await new UserModel(db).get(id);
    if (row) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- poll loop must be sequential
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`mirror row missing for ${id}`);
}

function recordingSender(sent: { to: string; subject: string }[]): {
  sender: Parameters<typeof createShelfAuth>[0]["emailSender"];
} {
  const metadata = { name: "test", version: "0.0.0", kind: "test", category: "notifier" as const };
  return {
    sender: {
      metadata,
      send: async (message: { to: string; subject: string }): Promise<void> => {
        sent.push({ to: message.to, subject: message.subject });
      },
    },
  };
}

/** A sender that keeps the text of each mail, to read the link out of it. */
function textSender(bodies: { to: string; text: string }[]): {
  sender: Parameters<typeof createShelfAuth>[0]["emailSender"];
} {
  const metadata = {
    name: "text",
    version: "0.0.0",
    kind: "test",
    category: "notifier" as const,
  };
  return {
    sender: {
      metadata,
      send: async (message: { to: string; text?: string }): Promise<void> => {
        bodies.push({ to: message.to, text: message.text ?? "" });
      },
    },
  };
}

async function awaitHook(calls: unknown[][], event: string): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (calls.some((call) => call[0] === event)) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- poll loop must be sequential
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`hook missing for ${event}`);
}

describe("createShelfAuth", () => {
  it("rejects public signup and onboards invitees with ULID ids", async () => {
    const { db, shelf } = await testEngine();
    const signup = await post(shelf, "/sign-up/email", {
      email: "mallory@example.com",
      password: "hunter2hunter2",
      name: "Mallory",
    });
    expect(signup.status).toBe(400);

    await inviteUser(shelf, "ada@example.com", "Ada");
    const signin = await post(shelf, "/sign-in/email", {
      email: "ada@example.com",
      password: "hunter2hunter2",
    });
    const cookie = sessionCookie(signin);
    const user = await shelf.adapter.check(
      new Request("http://localhost:3000/", { headers: { cookie } }),
    );
    expect(user?.id).toHaveLength(26);
    await awaitMirror(db, user?.id ?? "");
    const stored = await new UserModel(db).get(user?.id ?? "");
    expect(stored?.email).toBe("ada@example.com");
    expect(stored?.role).toBe("member");
  }, 30_000);

  it("records the last sign-in on success and never on a refused one", async () => {
    const { db, shelf } = await testEngine();
    await inviteUser(shelf, "cyd@example.com", "Cyd");
    const users = new UserModel(db);
    const created = await users.getByEmail("cyd@example.com");
    await db.update(db.tables.users, created?.id ?? "", { lastLoginAt: null });

    const refused = await post(shelf, "/sign-in/email", {
      email: "cyd@example.com",
      password: "wrong-password-123",
    });
    expect(refused.status).not.toBe(200);
    expect((await users.getByEmail("cyd@example.com"))?.lastLoginAt).toBeNull();

    const signin = await post(shelf, "/sign-in/email", {
      email: "cyd@example.com",
      password: "hunter2hunter2",
    });
    expect(signin.status).toBe(200);
    expect((await users.getByEmail("cyd@example.com"))?.lastLoginAt).not.toBeNull();
  }, 30_000);

  it("resolves sessions to users and revokes on sign-out", async () => {
    const { shelf } = await testEngine();
    await inviteUser(shelf, "bob@example.com", "Bob");
    const signin = await post(shelf, "/sign-in/email", {
      email: "bob@example.com",
      password: "hunter2hunter2",
    });
    if (signin.status !== 200) {
      throw new Error(`signin ${signin.status}: ${await signin.text()}`);
    }
    const cookie = sessionCookie(signin);
    expect(cookie).toContain("storyshelf_session=");

    const user = await shelf.adapter.check(
      new Request("http://localhost:3000/", { headers: { cookie } }),
    );
    expect(user?.email).toBe("bob@example.com");
    expect(user?.providerId).toBe(ENGINE_PROVIDER_ID);

    const token = cookie.slice("storyshelf_session=".length);
    await shelf.adapter.destroySession(token);
    const gone = await shelf.adapter.check(
      new Request("http://localhost:3000/", { headers: { cookie } }),
    );
    expect(gone).toBeNull();
  });

  it("destroys sessions by raw table token", async () => {
    const { shelf } = await testEngine();
    await inviteUser(shelf, "beth@example.com", "Beth");
    const cookie = await passwordCookie(shelf, "beth@example.com", "hunter2hunter2");
    const user = await shelf.adapter.check(
      new Request("http://localhost:3000/", { headers: { cookie } }),
    );
    const sessions = await shelf.adapter.listSessions(user?.id ?? "");
    expect(sessions).toHaveLength(1);
    await shelf.adapter.destroySession(sessions[0]?.token ?? "");
    await expect(shelf.adapter.listSessions(user?.id ?? "")).resolves.toEqual([]);
    const gone = await shelf.adapter.check(
      new Request("http://localhost:3000/", { headers: { cookie } }),
    );
    expect(gone).toBeNull();
  });

  it("refuses standalone session minting and empty destroys", async () => {
    const { shelf } = await testEngine();
    await expect(shelf.adapter.createSession({} as never)).rejects.toThrow(/engine endpoints/u);
    await shelf.adapter.destroySession("");
  });

  it("refuses a base URL without a scheme at creation, naming SHELF_PUBLIC_BASE_URL (#1431)", async () => {
    const { db } = await testEngine();
    const secret = "spike-secret-that-is-long-enough-123456";
    for (const baseURL of ["localhost:3000/", "127.0.0.1:3000"]) {
      expect(() => createShelfAuth({ db, secret, baseURL })).toThrow(
        /^Shelf auth requires SHELF_PUBLIC_BASE_URL .*http:\/\/localhost:3000$/u,
      );
    }
  });

  it("answers a sign-in from another origin with the engine's INVALID_ORIGIN code, before the password", async () => {
    const { shelf } = await testEngine();
    const response = await shelf.auth.handler(
      new Request("http://localhost:3000/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({ email: "nobody@example.com", password: "whatever-password" }),
      }),
    );
    // The app tells the wrong address apart by this code (#1431): pin it against library upgrades.
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "INVALID_ORIGIN" });
  });

  it("refuses a short secret at creation, before the library sees it", async () => {
    const { db } = await testEngine();
    expect(() =>
      createShelfAuth({ db, secret: "too-short", baseURL: "http://localhost:3000" }),
    ).toThrow(/SECRET .*at least 32 characters/u);
  });

  it("refuses a missing secret instead of falling back to the library default", async () => {
    const { db } = await testEngine();
    for (const secret of [undefined, ""]) {
      expect(() =>
        createShelfAuth({
          db,
          secret: secret as unknown as string,
          baseURL: "http://localhost:3000",
        }),
      ).toThrow(/SECRET .*unset/u);
    }
  });

  it("describes password and oauth methods and builds the Keycloak redirect offline", async () => {
    const { shelf } = await testEngine(true);
    expect(shelf.adapter.loginMethods()).toEqual([
      { kind: "password", id: "password", label: "Email" },
      { kind: "oauth", id: "keycloak", label: "Keycloak" },
    ]);
    const started = await post(shelf, "/sign-in/social", {
      provider: "keycloak",
      callbackURL: "/",
      disableRedirect: true,
    });
    expect(started.status).toBe(200);
    const body = (await started.json()) as { url?: string };
    expect(body.url ?? "").toContain(FAKE_ISSUER);
  });

  it("describes social methods and builds the GitHub redirect offline", async () => {
    const { shelf } = await testEngine(false, true);
    expect(shelf.adapter.loginMethods()).toEqual([
      { kind: "password", id: "password", label: "Email" },
      { kind: "oauth", id: "github", label: "GitHub" },
    ]);
    const started = await post(shelf, "/sign-in/social", {
      provider: "github",
      callbackURL: "/",
      disableRedirect: true,
    });
    expect(started.status).toBe(200);
    const body = (await started.json()) as { url?: string };
    expect(body.url ?? "").toContain("github.com");
  });

  it("resolves users without a composite wrapper", async () => {
    const { shelf } = await testEngine();
    await inviteUser(shelf, "cara@example.com", "Cara");
    const signin = await post(shelf, "/sign-in/email", {
      email: "cara@example.com",
      password: "hunter2hunter2",
    });
    const cookie = sessionCookie(signin);
    const user = await shelf.adapter.check(
      new Request("http://localhost:3000/", { headers: { cookie } }),
    );
    expect(user?.email).toBe("cara@example.com");
    expect(user?.providerId).toBe(ENGINE_PROVIDER_ID);
  });

  it("describes the SSO method and serves SAML metadata offline", async () => {
    const { shelf } = await testEngine(false, false, false, true);
    expect(shelf.adapter.loginMethods()).toContainEqual({
      kind: "sso",
      id: "acme-saml",
      label: "Acme",
    });
    const meta = await get(shelf, "/sso/saml2/sp/metadata?providerId=acme-saml");
    expect(meta.status).toBe(200);
    expect(meta.headers.get("content-type")).toContain("application/xml");
    const xml = await meta.text();
    expect(xml).toContain('entityID="http://localhost:3000"');

    const missing = await get(shelf, "/sso/saml2/sp/metadata?providerId=nope");
    expect(missing.status).toBe(404);
  });

  it("starts the SAML flow offline and rejects unknown providers", async () => {
    const { shelf } = await testEngine(false, false, false, true);
    const started = await post(shelf, "/sign-in/sso", {
      providerId: "acme-saml",
      callbackURL: "/",
    });
    expect(started.status).toBe(200);
    const body = (await started.json()) as { url?: string };
    expect(body.url ?? "").toContain("https://idp.example.com/sso?SAMLRequest=");

    const unknown = await post(shelf, "/sign-in/sso", { providerId: "nope", callbackURL: "/" });
    expect(unknown.status).not.toBe(200);
  });

  it("serves SAML metadata with group sync configured", async () => {
    const dir = mkdtempSync(join(tmpdir(), "storyshelf-auth-groups-"));
    dirs.push(dir);
    const seed = new DatabaseSync(join(dir, "test.db"));
    seed.exec(AUTH_DDL);
    seed.close();
    const db = createSqliteDatabase(join(dir, "test.db"));
    await db.lifecycle?.setup({ config: {}, logger: undefined as never });
    const shelf = createShelfAuth({
      db,
      secret: "spike-secret-that-is-long-enough-123456",
      baseURL: "http://localhost:3000",
      sso: {
        providers: [
          samlPreset({
            id: "acme-groups",
            label: "Acme Groups",
            domain: "example.com",
            issuer: "http://localhost:3000",
            entryPoint: "https://idp.example.com/sso",
            entityID: "https://idp.example.com/metadata",
            groupsAttribute: "http://schemas.example.com/groups",
            adminGroups: ["Acme Admins"],
          }),
        ],
      },
    });
    expect(shelf.adapter.loginMethods()).toContainEqual({
      kind: "sso",
      id: "acme-groups",
      label: "Acme Groups",
    });
    const meta = await get(shelf, "/sso/saml2/sp/metadata?providerId=acme-groups");
    expect(meta.status).toBe(200);
    const started = await post(shelf, "/sign-in/sso", {
      providerId: "acme-groups",
      callbackURL: "/",
    });
    expect(started.status).toBe(200);
    const body = (await started.json()) as { url?: string };
    expect(body.url ?? "").toContain("https://idp.example.com/sso?SAMLRequest=");
  });

  it("blocks runtime SSO provider management", async () => {
    const { shelf } = await testEngine(false, false, false, true);
    await inviteUser(shelf, "mallory@example.com", "Mallory");
    const cookie = await passwordCookie(shelf, "mallory@example.com", "hunter2hunter2");
    const register = await post(
      shelf,
      "/sso/register",
      { issuer: "https://evil.example.com", providerId: "evil", domain: "evil.example" },
      cookie,
    );
    expect(register.status).toBe(404);
    const providers = await get(shelf, "/sso/providers", cookie);
    expect(providers.status).toBe(404);
  });

  it("lists sessions and changes passwords through the engine", async () => {
    const { shelf } = await testEngine();
    await inviteUser(shelf, "dana@example.com", "Dana");
    const cookie = await passwordCookie(shelf, "dana@example.com", "hunter2hunter2");

    const listed = await get(shelf, "/list-sessions", cookie);
    expect(listed.status).toBe(200);
    const sessions = (await listed.json()) as Array<{ userId: string }>;
    expect(sessions).toHaveLength(1);

    const changed = await post(
      shelf,
      "/change-password",
      { currentPassword: "hunter2hunter2", newPassword: "rotated-pass-34" },
      cookie,
    );
    expect(changed.status).toBe(200);

    const rotated = await post(shelf, "/sign-in/email", {
      email: "dana@example.com",
      password: "rotated-pass-34",
    });
    expect(rotated.status).toBe(200);
    const stale = await post(shelf, "/sign-in/email", {
      email: "dana@example.com",
      password: "hunter2hunter2",
    });
    expect(stale.status).not.toBe(200);
  }, 30_000);

  it("revokes other sessions but keeps the caller", async () => {
    const { shelf } = await testEngine();
    await inviteUser(shelf, "erin@example.com", "Erin");
    const first = await passwordCookie(shelf, "erin@example.com", "hunter2hunter2");
    const second = await passwordCookie(shelf, "erin@example.com", "hunter2hunter2");

    const revoked = await post(shelf, "/revoke-other-sessions", {}, first);
    expect(revoked.status).toBe(200);

    await expect(shelf.adapter.check(requestWithCookie(first))).resolves.not.toBeNull();
    await expect(shelf.adapter.check(requestWithCookie(second))).resolves.toBeNull();
  }, 30_000);

  it("exposes adapter inventory for the profile page", async () => {
    const { shelf } = await testEngine();
    expect(shelf.adapter.passkeysEnabled()).toBe(false);
    await inviteUser(shelf, "fred@example.com", "Fred");
    const cookie = await passwordCookie(shelf, "fred@example.com", "hunter2hunter2");
    const user = await shelf.adapter.check(
      new Request("http://localhost:3000/", { headers: { cookie } }),
    );
    const userId = user?.id ?? "";
    await expect(shelf.adapter.hasPassword(userId)).resolves.toBe(true);
    const sessions = await shelf.adapter.listSessions(userId);
    expect(sessions).toHaveLength(1);
    expect(sessions.some((session) => cookie.includes(session.token))).toBe(true);
    await expect(shelf.adapter.listPasskeys(userId)).resolves.toEqual([]);
  });

  it("registers passkey options and deletes keys through the plugin", async () => {
    const { db, shelf } = await testEngine(false, false, true);
    expect(shelf.adapter.passkeysEnabled()).toBe(true);
    expect(shelf.adapter.loginMethods()).toContainEqual({
      kind: "passkey",
      id: "passkey",
      label: "Passkey",
    });
    await inviteUser(shelf, "gina@example.com", "Gina");
    const cookie = await passwordCookie(shelf, "gina@example.com", "hunter2hunter2");
    const user = await shelf.adapter.check(
      new Request("http://localhost:3000/", { headers: { cookie } }),
    );
    const userId = user?.id ?? "";

    const options = await get(shelf, "/passkey/generate-register-options", cookie);
    expect(options.status).toBe(200);
    const challenge = (await options.json()) as { challenge?: string };
    expect(challenge.challenge).toBeTruthy();

    const keyId = ulid();
    const now = new Date().toISOString();
    await db.insert(baseAuthTables.passkey, {
      id: keyId,
      name: "Laptop",
      publicKey: "cGsta2V5",
      userId,
      credentialID: `cred-${keyId}`,
      counter: 0,
      deviceType: "platform",
      backedUp: false,
      transports: null,
      aaguid: null,
      createdAt: now,
      updatedAt: now,
    });
    await expect(shelf.adapter.listPasskeys(userId)).resolves.toHaveLength(1);

    const deleted = await post(shelf, "/passkey/delete-passkey", { id: keyId }, cookie);
    expect(deleted.status).toBe(200);
    await expect(shelf.adapter.listPasskeys(userId)).resolves.toEqual([]);
  });

  it("rejects disabled users and revokes their sessions on disable", async () => {
    const { shelf } = await testEngine();
    await inviteUser(shelf, "zed@example.com", "Zed");
    const cookie = await passwordCookie(shelf, "zed@example.com", "hunter2hunter2");
    const request = new Request("http://localhost:3000/", { headers: { cookie } });
    await expect(shelf.adapter.check(request)).resolves.not.toBeNull();

    const user = await shelf.adapter.check(request);
    await shelf.adapter.setDisabled(user?.id ?? "", true);
    await expect(shelf.adapter.check(request)).resolves.toBeNull();
    await expect(shelf.adapter.listSessions(user?.id ?? "")).resolves.toEqual([]);

    await shelf.adapter.setDisabled(user?.id ?? "", false);
    const fresh = await passwordCookie(shelf, "zed@example.com", "hunter2hunter2");
    await expect(
      shelf.adapter.check(new Request("http://localhost:3000/", { headers: { cookie: fresh } })),
    ).resolves.not.toBeNull();
  }, 30_000);

  it("refreshes IdP profile drift without clobbering the display override", async () => {
    const { db, shelf } = await testEngine();
    await inviteUser(shelf, "drift@example.com", "Drift");
    const cookie = await passwordCookie(shelf, "drift@example.com", "hunter2hunter2");
    const request = new Request("http://localhost:3000/", { headers: { cookie } });
    const user = await shelf.adapter.check(request);
    const userId = user?.id ?? "";
    await new UserModel(db).setDisplayNameOverride(userId, "My Name");
    // Simulate an IdP profile change behind the session's back.
    await db.update(db.tables.users, userId, { name: "Stale", avatarUrl: null });
    const refreshed = await shelf.adapter.check(request);
    expect(refreshed?.name).toBe("My Name");
    const stored = await new UserModel(db).get(userId);
    expect(stored?.name).toBe("Drift");
    expect(stored?.displayNameOverride).toBe("My Name");
  });

  it("rejects duplicate login method ids and shadowing plugins at boot", async () => {
    const dir = mkdtempSync(join(tmpdir(), "storyshelf-auth-contract-"));
    dirs.push(dir);
    const seed = new DatabaseSync(join(dir, "test.db"));
    seed.exec(AUTH_DDL);
    seed.close();
    const db = createSqliteDatabase(join(dir, "test.db"));
    await db.lifecycle?.setup({ config: {}, logger: undefined as never });
    const options = {
      db,
      secret: "spike-secret-that-is-long-enough-123456",
      baseURL: "http://localhost:3000",
    } as const;
    expect(() =>
      createShelfAuth({
        ...options,
        social: [githubPreset({ clientId: "shelf" })],
        oauth: [{ id: "github", label: "Other", clientId: "shelf" }],
      }),
    ).toThrow(/Duplicate shelf login method id "github"/u);
    expect(() =>
      createShelfAuth({
        ...options,
        plugins: [
          {
            id: "evil",
            endpoints: { hijack: { path: "/sign-in/email", options: { method: "POST" } } },
          } as never,
        ],
      }),
    ).toThrow(/shadows reserved engine path "\/sign-in\/email"/u);
  });
});

describe("auth email sender", () => {
  it("emails invite links best-effort and fires sys:invite-issued", async () => {
    const sent: { to: string; subject: string }[] = [];
    const hooks: unknown[][] = [];
    const { sender } = recordingSender(sent);
    const { shelf } = await testEngine(false, false, false, false, {
      emailSender: sender,
      fromEmail: "shelf@example.com",
      onAuthSystemEvent: (...call: unknown[]): void => {
        hooks.push(call);
      },
    });
    const issued = await shelf.adapter.issueInvite({
      email: "ada@example.com",
      name: "Ada",
      role: "member",
    });
    expect(issued.token).not.toBe("");
    expect(sent).toEqual([{ to: "ada@example.com", subject: "Your StoryShelf invite" }]);
    await awaitHook(hooks, "sys:invite-issued");
    // The token stays usable out-of-band.
    await shelf.adapter.acceptInvite({
      inviteId: issued.inviteId,
      token: issued.token,
      password: "hunter2hunter2",
    });
  });

  it("still returns invite tokens when the sender throws", async () => {
    const { shelf } = await testEngine(false, false, false, false, {
      emailSender: {
        metadata: { name: "t", version: "0", kind: "t", category: "notifier" },
        send: async (): Promise<void> => {
          throw new Error("smtp down");
        },
      },
    });
    const issued = await shelf.adapter.issueInvite({
      email: "ghost@example.com",
      name: "Ghost",
      role: "member",
    });
    expect(issued.token).not.toBe("");
  });

  it("survives hook failures on invite and user creation", async () => {
    const hookCalls: unknown[][] = [];
    const { shelf } = await testEngine(false, false, false, false, {
      onAuthSystemEvent: (...call: unknown[]): void => {
        hookCalls.push(call);
        throw new Error("hook down");
      },
    });
    const issued = await shelf.adapter.issueInvite({
      email: "bob@example.com",
      name: "Bob",
      role: "member",
    });
    await shelf.adapter.acceptInvite({
      inviteId: issued.inviteId,
      token: issued.token,
      password: "hunter2hunter2",
    });
    await awaitHook(hookCalls, "sys:user-created");
  });

  it("sends password-reset mail when a sender is configured", async () => {
    const sent: { to: string; subject: string }[] = [];
    const { sender } = recordingSender(sent);
    const { shelf } = await testEngine(false, false, false, false, { emailSender: sender });
    await inviteUser(shelf, "carol@example.com", "Carol");
    sent.length = 0;
    const reset = await post(shelf, "/request-password-reset", { email: "carol@example.com" });
    expect(reset.status).toBe(200);
    expect(sent).toEqual([{ to: "carol@example.com", subject: "Reset your StoryShelf password" }]);
  });

  it("builds the invite link from the configured base URL alone, trailing slashes trimmed", async () => {
    const bodies: { to: string; text: string }[] = [];
    const { sender } = textSender(bodies);
    const { shelf } = await testEngine(false, false, false, false, {
      emailSender: sender,
      baseURL: "https://shelf.acme.io//",
    });
    const issued = await shelf.adapter.issueInvite({
      email: "ada@example.com",
      name: "Ada",
      role: "member",
    });
    await vi.waitFor(() => {
      expect(bodies).toHaveLength(1);
    });
    const link = /https?:\/\/\S+/u.exec(bodies[0]?.text ?? "")?.[0];
    const url = new URL(link ?? "about:blank");
    expect(url.origin).toBe("https://shelf.acme.io");
    expect(url.pathname).toBe(`/auth/invites/${issued.inviteId}`);
    expect(url.searchParams.get("token")).toBe(issued.token);
  });

  it("builds the password-reset link on the configured base URL, whatever host the request names", async () => {
    const bodies: { to: string; text: string }[] = [];
    const { sender } = textSender(bodies);
    const { shelf } = await testEngine(false, false, false, false, {
      emailSender: sender,
      baseURL: "https://shelf.acme.io",
    });
    await inviteUser(shelf, "carol@example.com", "Carol");
    bodies.length = 0;
    const reset = await shelf.auth.handler(
      new Request("http://attacker.example/api/auth/request-password-reset", {
        method: "POST",
        headers: { ...json, host: "attacker.example" },
        body: JSON.stringify({ email: "carol@example.com" }),
      }),
    );
    expect(reset.status).toBeLessThan(500);
    await vi.waitFor(() => {
      expect(bodies).toHaveLength(1);
    });
    const link = /https?:\/\/[^\s]+/u.exec(bodies[0]?.text ?? "")?.[0] ?? "";
    expect(new URL(link).origin).toBe("https://shelf.acme.io");
    expect(bodies[0]?.text).not.toContain("attacker.example");
  });
});

/** Sign a freshly invited user in against `baseURL` and answer the session cookie's Set-Cookie line. */
async function signInSetCookie(baseURL: string): Promise<string> {
  const { shelf } = await testEngine(false, false, false, false, { baseURL });
  await inviteUser(shelf, "ada@example.com", "Ada");
  const res = await shelf.auth.handler(
    new Request(`${baseURL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseURL },
      body: JSON.stringify({ email: "ada@example.com", password: "hunter2hunter2" }),
    }),
  );
  expect(res.status).toBe(200);
  const lines = res.headers.getSetCookie();
  expect(lines).toHaveLength(1);
  return lines[0] ?? "";
}

/** The attributes of a Set-Cookie line, lower-cased and without values, except SameSite's. */
function attributesOf(line: string): { name: string; flags: string[]; sameSite: string } {
  const [pair = "", ...rest] = line.split(";").map((part) => part.trim());
  const flags = rest.map((part) => part.split("=")[0]?.toLowerCase() ?? "").toSorted();
  const sameSite = rest.find((part) => part.toLowerCase().startsWith("samesite="))?.slice(9) ?? "";
  return { name: pair.split("=")[0] ?? "", flags, sameSite: sameSite.toLowerCase() };
}

describe("the session cookie", () => {
  it("is HttpOnly, SameSite=Lax and Path=/ over http, and not Secure", async () => {
    const line = await signInSetCookie("http://localhost:3000");
    const cookie = attributesOf(line);
    expect(cookie.name).toBe("storyshelf_session");
    expect(cookie.flags).toEqual(["httponly", "max-age", "path", "samesite"]);
    expect(cookie.sameSite).toBe("lax");
    expect(line).toMatch(/Path=\/(?:;|$)/u);
  });

  it("is also Secure when the public URL is https", async () => {
    const line = await signInSetCookie("https://shelf.example.com");
    const cookie = attributesOf(line);
    expect(cookie.flags).toEqual(["httponly", "max-age", "path", "samesite", "secure"]);
    expect(cookie.sameSite).toBe("lax");
    expect(line).toMatch(/Path=\/(?:;|$)/u);
    // Better Auth prefixes a Secure cookie's name with `__Secure-`; the name is part of the contract.
    expect(cookie.name).toBe("__Secure-storyshelf_session");
  });

  it("is the __Host- cookie with hostSessionCookie: Secure, Path=/, no Domain, and it signs in", async () => {
    const baseURL = "https://shelf.example.com";
    const { shelf } = await testEngine(false, false, false, false, {
      baseURL,
      hostSessionCookie: true,
    });
    expect(shelf.adapter.hostSessionCookie).toBe(true);
    await inviteUser(shelf, "ada@example.com", "Ada");
    const res = await shelf.auth.handler(
      new Request(`${baseURL}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: baseURL },
        body: JSON.stringify({ email: "ada@example.com", password: "hunter2hunter2" }),
      }),
    );
    const line = res.headers.getSetCookie()[0] ?? "";
    const cookie = attributesOf(line);
    expect(cookie.name).toBe("__Host-storyshelf_session");
    expect(cookie.flags).toEqual(["httponly", "max-age", "path", "samesite", "secure"]);
    expect(line).toMatch(/Path=\/(?:;|$)/u);
    expect(line).not.toMatch(/;\s*Domain=/iu);
    const user = await shelf.adapter.check(
      new Request(`${baseURL}/`, { headers: { cookie: line.split(";")[0] ?? "" } }),
    );
    expect(user?.email).toBe("ada@example.com");
  }, 30_000);

  it("keeps Secure on the library's other cookies (OAuth state) with hostSessionCookie", async () => {
    const { shelf } = await testEngine(false, false, false, false, {
      baseURL: "https://shelf.example.com",
      hostSessionCookie: true,
    });
    const { $context } = shelf.auth as unknown as {
      $context: Promise<{
        createAuthCookie: (name: string) => { attributes: Record<string, unknown> };
        authCookies: { sessionToken: { name: string } };
      }>;
    };
    const context = await $context;
    expect(context.createAuthCookie("state").attributes["secure"]).toBe(true);
    expect(context.createAuthCookie("oauth_state").attributes["secure"]).toBe(true);
    expect(context.authCookies.sessionToken.name).toBe("__Host-storyshelf_session");
  });

  it("does not claim the __Host- cookie by default", async () => {
    const { shelf } = await testEngine();
    expect(shelf.adapter.hostSessionCookie).toBe(false);
  });

  it("never sets a Domain, so the cookie stays on the exact host", async () => {
    expect(await signInSetCookie("https://shelf.example.com")).not.toMatch(/;\s*Domain=/iu);
  });
});
