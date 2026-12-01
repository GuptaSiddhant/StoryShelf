import { createShelfAuth, samlPreset } from "@storyshelf/auth";
import { createTestProject, makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";

const silentLogger = pino({ level: "silent" });
const BASE_URL = "http://localhost:3000";

async function testApp(config: { publicBaseUrl?: string } = {}) {
  const db = createSqliteDatabase(":memory:");
  await db.lifecycle?.setup({ config: {}, logger: silentLogger });
  const shelf = createShelfAuth({
    db,
    secret: "spike-secret-that-is-long-enough-123456",
    baseURL: BASE_URL,
    oauth: [
      {
        id: "keycloak",
        label: "Keycloak",
        clientId: "storyshelf",
        clientSecret: "shh",
        authorizationUrl: "https://idp.example.com/auth",
        tokenUrl: "https://idp.example.com/token",
        userInfoUrl: "https://idp.example.com/userinfo",
      },
    ],
    sso: {
      providers: [
        samlPreset({
          id: "acme-saml",
          label: "Acme",
          domain: "example.com",
          issuer: BASE_URL,
          entryPoint: "https://idp.example.com/sso",
          cert: "FAKE-CERT",
          entityID: "https://idp.example.com/metadata",
        }),
      ],
    },
  });
  const { storage } = makeStorage();
  return createShelfApp({
    database: db,
    storage,
    auth: shelf.adapter,
    logger: silentLogger,
    config,
  });
}

describe("well-known relying-party documents", () => {
  it("serves the RP helper document without a session", async () => {
    const response = await (await testApp()).request("/.well-known/openid-configuration");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = (await response.json()) as {
      issuer: string;
      redirect_uris: string[];
      providers: Array<{ id: string; label: string }>;
      response_types_supported: string[];
    };
    expect(body.issuer).toBe("http://localhost");
    expect(body.response_types_supported).toEqual(["code"]);
    expect(body.redirect_uris).toEqual([
      "http://localhost/api/auth/callback/keycloak",
      "http://localhost/api/auth/sso/callback/acme-saml",
      "http://localhost/api/auth/sso/saml2/sp/acs/acme-saml",
    ]);
    expect(body.providers).toEqual([
      { id: "keycloak", label: "Keycloak" },
      { id: "acme-saml", label: "Acme" },
    ]);
  });

  it("names the confirmed public origin as the issuer when there is one", async () => {
    const response = await (
      await testApp({ publicBaseUrl: "https://shelf.example.com" })
    ).request("/.well-known/openid-configuration");
    const body = (await response.json()) as { issuer: string; redirect_uris: string[] };
    expect(body.issuer).toBe("https://shelf.example.com");
    expect(body.redirect_uris[0]).toBe("https://shelf.example.com/api/auth/callback/keycloak");
  });

  it("redirects change-password to the profile page", async () => {
    const response = await (await testApp()).request("/.well-known/change-password");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/profile");
  });
});

describe("api-catalog (RFC 9727)", () => {
  it("serves relative links when no origin is confirmed, ignoring the Host", async () => {
    const app = await testApp();
    const response = await app.request("/.well-known/api-catalog", {
      headers: { host: "evil.example" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
    );
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    const body = (await response.json()) as { linkset: Record<string, unknown>[] };
    expect(body.linkset).toEqual([
      {
        anchor: "/api/v1/",
        "service-desc": [
          { href: "/api/v1/openapi.json", type: "application/vnd.oai.openapi+json" },
        ],
        "service-doc": [{ href: "https://storyshelf.js.org/guides/api/", type: "text/html" }],
        status: [{ href: "/api/v1/health", type: "application/json" }],
      },
    ]);
  });

  it("serves absolute links from a configured public origin", async () => {
    const app = await testApp({ publicBaseUrl: "https://shelf.example.com/" });
    const body = (await (await app.request("/.well-known/api-catalog")).json()) as {
      linkset: { anchor: string; status: { href: string }[] }[];
    };
    expect(body.linkset[0]?.anchor).toBe("https://shelf.example.com/api/v1/");
    expect(body.linkset[0]?.status[0]?.href).toBe("https://shelf.example.com/api/v1/health");
  });

  it("answers HEAD with the same headers and no body", async () => {
    const response = await (
      await testApp()
    ).request("/.well-known/api-catalog", {
      method: "HEAD",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/linkset+json");
    expect(await response.text()).toBe("");
  });
});

async function pagesApp() {
  const { db } = makeDatabase();
  const project = await createTestProject(db, db.tables, { name: "web" });
  const { storage } = makeStorage();
  const app = createShelfApp({ database: db, storage, logger: silentLogger });
  return { app, slug: project.slug };
}

function expectDiscoveryLink(page: Response, path: string): void {
  expect(page.status, path).toBe(200);
  expect(page.headers.get("content-type"), path).toContain("text/html");
  const link = page.headers.get("link") ?? "";
  expect(link).toContain('</.well-known/api-catalog>; rel="api-catalog"');
  expect(link).toContain(
    '</api/v1/openapi.json>; rel="service-desc"; type="application/vnd.oai.openapi+json"',
  );
  expect(link).toContain('<https://storyshelf.js.org/guides/api/>; rel="service-doc"');
}

describe("Link header (RFC 8288)", () => {
  it("is on the home page and a project page", async () => {
    const { app, slug } = await pagesApp();
    const headers = { accept: "text/html" };
    expectDiscoveryLink(await app.request("/", { headers }), "/");
    const projectPath = `/projects/${slug}/builds`;
    expectDiscoveryLink(await app.request(projectPath, { headers }), projectPath);
  });

  it("is absent from the API and from a signed-URL refusal", async () => {
    const { app } = await pagesApp();
    const health = await app.request("/api/v1/health");
    expect(health.status).toBe(200);
    expect(health.headers.get("link")).toBeNull();
    const refused = await app.request("/_s/not-a-token/index.html");
    expect(refused.status).toBe(404);
    expect(refused.headers.get("link")).toBeNull();
  });
});
