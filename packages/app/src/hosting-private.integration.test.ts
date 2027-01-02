import { MemberModel } from "@storyshelf/core/models";
/**
 * Private Storybook access with `testing` off (#279, ADR 0051): a hosting-only instance with sign-in
 * on and a private project serves its published Storybook to members, hides it from everyone else,
 * hands out read grants, and answers CORS only where no credentials are involved. No `testing`
 * option anywhere in this file: capture routes must stay absent.
 */
import type { Build, Project } from "@storyshelf/core/schema";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { signStorybookToken, storybookDir, storybookReadPath } from "@storyshelf/core/utils";
import { createHash } from "node:crypto";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { createShelfApp } from "./index.tsx";
import { SANDBOX_CSP, sandboxHeaders } from "./routers/published-access.ts";
import { stubAuth } from "./test-helpers/stub-auth.ts";

const SECRET = "hosting-private-secret-hosting-private-secret";
const BUILD = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const ASSET = Buffer.from("console.log('private asset');".repeat(20));
const ETAG = `"${createHash("sha256").update(ASSET).digest("hex")}"`;
const member = { id: "u1", email: "a@example.com", name: "Ada", role: "member" as const };

const apps: ReturnType<typeof createShelfApp>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => await app.lifecycle.teardown()));
});

const PATHS = {
  "the canonical file route": `/projects/test-project/storybook/build/${BUILD}/assets/app.js`,
  "the ULID short link": `/_/${BUILD}/assets/app.js`,
  "the slug short link": "/_/test-project/assets/app.js",
} as const;
const PATH_ENTRIES = Object.entries(PATHS);

const project = (): Project =>
  ({
    id: "p1",
    name: "Test",
    slug: "test-project",
    gitRepository: "owner/repo",
    gitDefaultBranch: "main",
    pixelThreshold: 0.1,
    maxDiffRatio: 0.01,
    publicBranchRegex: null,
    executePlay: false,
    playTimeoutMs: 10_000,
    storybookMeta: null,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  }) as Project;

const build = (isPublic: boolean): Build =>
  ({
    id: BUILD,
    projectId: "p1",
    gitSha: "sha-build",
    gitBranch: "main",
    isDefault: true,
    public: isPublic,
    status: "approved",
    snapshotCount: 0,
    changedCount: 0,
    approvedCount: 0,
    rejectedCount: 0,
    inheritedCount: 0,
    affectedOnly: true,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
  }) as Build;

interface BootOptions {
  user?: typeof member | null;
  publicBuild?: boolean;
  mode?: "trusted" | "sandboxed";
}

/** A hosting-only app (no `testing`), sign-in on, one build whose asset is content-addressed. */
async function boot(options: BootOptions = {}) {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  await db.insert(db.tables.projects, project());
  await db.insert(db.tables.builds, build(options.publicBuild === true));
  await new MemberModel(db).set("p1", member.id, "viewer");
  const dir = storybookDir("p1", BUILD);
  objects.set(
    `${dir}/manifest.json`,
    Buffer.from(JSON.stringify({ "assets/app.js": ETAG.slice(1, -1) })),
  );
  objects.set(`content/${ETAG.slice(1, -1)}`, ASSET);
  objects.set(`${dir}/index.html`, Buffer.from("<html>manager</html>"));
  objects.set(`${dir}/iframe.html`, Buffer.from("<html>preview</html>"));
  const app = createShelfApp({
    database: db,
    storage,
    logger: pino({ level: "silent" }),
    auth: stubAuth(options.user === undefined ? member : options.user),
    config: {
      secret: SECRET,
      ...(options.mode === undefined ? {} : { storybookHosting: { mode: options.mode } }),
    },
  });
  apps.push(app);
  await app.lifecycle.setup();
  return app;
}

const token = (purpose: "read" | "capture", overrides: { buildId?: string } = {}): string =>
  signStorybookToken({ secret: SECRET, projectId: "p1", buildId: BUILD, purpose, ...overrides });

describe("a signed-in member opens a private build with testing off", () => {
  it.each(PATH_ENTRIES)("serves %s privately, with a content-hash ETag", async (_name, path) => {
    const app = await boot();
    const response = await app.request(path);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(ASSET.toString());
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(response.headers.get("etag")).toBe(ETAG);
    expect(response.headers.get("content-security-policy")).toBeNull();
  });

  it("sends exactly the header sandboxHeaders names for the family and mode, never allow-same-origin", async () => {
    const trusted = await boot({ mode: "trusted" });
    const { headers } = await trusted.request(PATHS["the canonical file route"]);
    expect(headers.get("content-security-policy")).toBe(
      sandboxHeaders("project", "trusted")["content-security-policy"] ?? null,
    );
    expect(sandboxHeaders("project", "sandboxed")).toEqual({
      "content-security-policy": SANDBOX_CSP,
    });
    expect(SANDBOX_CSP).not.toContain("allow-same-origin");
  });

  it("sandboxed mode sends the member to a read grant, private and unreferred", async () => {
    const app = await boot({ mode: "sandboxed" });
    const redirect = await app.request(PATHS["the canonical file route"]);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toMatch(/^\/_r\/[\w.-]+\/assets\/app\.js$/u);
    expect(redirect.headers.get("cache-control")).toBe("private, no-store");
    expect(redirect.headers.get("referrer-policy")).toBe("no-referrer");
    const served = await app.request(redirect.headers.get("location") ?? "");
    expect(served.status).toBe(200);
    expect(served.headers.get("content-security-policy")).toBe(SANDBOX_CSP);
    expect(served.headers.get("content-security-policy")).not.toContain("allow-same-origin");
  });
});

describe("an anonymous visitor to a private build", () => {
  it.each(PATH_ENTRIES)("gets a bare 404 from %s", async (_name, path) => {
    const app = await boot({ user: null });
    const response = await app.request(path);
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(await response.text()).not.toContain("test-project");
  });
});

describe("read grants with testing off", () => {
  it("serves the build at /_r/ with no session, no-store and no-referrer", async () => {
    const app = await boot({ user: null });
    const response = await app.request(`${storybookReadPath(token("read"))}iframe.html`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("preview");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("content-security-policy")).toBe(SANDBOX_CSP);
  });

  it("refuses a capture token on /_r/ with the one identical 404, and /_s/ is no route at all", async () => {
    const app = await boot({ user: null });
    const refused = await app.request(`/_r/${token("capture")}/iframe.html`);
    const garbage = await app.request("/_r/garbage/iframe.html");
    expect(refused.status).toBe(404);
    expect(await refused.text()).toBe(await garbage.text());
    expect(refused.headers.get("cache-control")).toBe("private, no-store");
    expect(refused.headers.get("referrer-policy")).toBe("no-referrer");
    for (const purpose of ["read", "capture"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one request at a time keeps failures readable
      const signed = await app.request(`/_s/${token(purpose)}/iframe.html`);
      expect(signed.status).toBe(404);
    }
  });
});

describe("cross-origin loading of published files", () => {
  it.each(PATH_ENTRIES)("lets a public build's %s load credentialless", async (_name, path) => {
    const app = await boot({ publicBuild: true, user: null });
    const response = await app.request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it.each(PATH_ENTRIES)(
    "gives a session-authorized private %s no CORS header",
    async (_name, path) => {
      const app = await boot();
      const response = await app.request(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    },
  );

  it("allows it for a read grant, which is itself the credential", async () => {
    const app = await boot({ user: null });
    const response = await app.request(`${storybookReadPath(token("read"))}assets/app.js`);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
  });
});

const bootWith = (publicBaseUrl: string) => () => {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  apps.push(createShelfApp({ database: db, storage, config: { publicBaseUrl } }));
};

describe("a public URL with a path", () => {
  it("is rejected at boot with the fix named, never trimmed", () => {
    expect(bootWith("https://host.example.com/prefix")).toThrow(
      /must be an origin \(https:\/\/host\.example\.com\).*not supported/u,
    );
    expect(bootWith("https://host.example.com/prefix/")).toThrow(
      /path-prefix hosting is not supported/u,
    );
    for (const bad of [
      "https://host.example.com/?x=1",
      "https://host.example.com?",
      "https://host.example.com/#",
      "https://host.example.com/#frag",
      "https://é.fr/?",
      "https://é.fr/#",
    ]) {
      expect(bootWith(bad)).toThrow(/must be an origin/u);
    }
    // Credentials never reach the message.
    expect(bootWith("https://user:s3cret@host.example.com/prefix")).toThrow(/^(?!.*s3cret)/su);
  });

  it("accepts an origin, with or without a trailing slash", () => {
    expect(bootWith("https://host.example.com")).not.toThrow();
    expect(bootWith("https://host.example.com/")).not.toThrow();
    expect(bootWith("https://é.fr/")).not.toThrow();
  });
});
