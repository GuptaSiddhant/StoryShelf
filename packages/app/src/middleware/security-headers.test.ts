import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { Hono } from "hono";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubAuth } from "../stub-auth.ts";
import { FRAME_HEADERS, securityHeaders } from "./security-headers.ts";

const HTML = "<!doctype html><title>t</title>";
const BASE = "shelf.example.com";
const SUBDOMAIN = {
  publicBaseUrl: `https://${BASE}`,
  storybookHosting: { mode: "subdomain", baseDomain: BASE },
} as const;

/** A bare app with the middleware and a few answers of each kind. */
function bare(config: Parameters<typeof securityHeaders>[0] = {}) {
  const app = new Hono();
  app.use("*", securityHeaders(config));
  app.get("/page", (c) => c.html(HTML));
  app.get("/json", (c) => c.json({ ok: true }));
  app.get("/own", (c) => c.text("x", 200, { "x-content-type-options": "custom" }));
  app.get("/policy", (c) => c.html(HTML, 200, { "content-security-policy": "default-src 'self'" }));
  app.get("/moved", () => Response.redirect("https://example.com/", 302));
  for (const path of [
    "/_/b1/iframe.html",
    "/_s/t/iframe.html",
    "/_r/t/iframe.html",
    "/projects/web/storybook/build/b1/iframe.html",
    "/projects/web/storybook/main/iframe.html",
  ]) {
    app.get(path, (c) => c.html(HTML));
  }
  return app;
}

describe("securityHeaders", () => {
  it("sends the frame policy and nosniff on a portal HTML page", async () => {
    const response = await bare().request("/page");
    expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("sends nosniff, and no frame policy, on a JSON answer", async () => {
    const response = await bare().request("/json");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBeNull();
    expect(response.headers.get("content-security-policy")).toBeNull();
  });

  it("keeps an answer's own nosniff value", async () => {
    const response = await bare().request("/own");
    expect(response.headers.get("x-content-type-options")).toBe("custom");
  });

  it("adds the frame policy beside a page's own policy", async () => {
    const response = await bare().request("/policy");
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'self', frame-ancestors 'self'",
    );
  });

  it("sets nosniff on an answer whose headers cannot be changed", async () => {
    const response = await bare().request("/moved");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://example.com/");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it.each([
    "/_/b1/iframe.html",
    "/_s/t/iframe.html",
    "/_r/t/iframe.html",
    "/projects/web/storybook/build/b1/iframe.html",
    "/projects/web/storybook/main/iframe.html",
  ])("leaves the frame policy off a published file at %s, with nosniff", async (path) => {
    const response = await bare().request(path);
    expect(response.headers.get("x-frame-options")).toBeNull();
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("frames only the portal host in subdomain mode; a content host gets nosniff alone", async () => {
    const app = bare(SUBDOMAIN);
    const portal = await app.request(`https://${BASE}/page`);
    expect(portal.headers.get("x-frame-options")).toBe("DENY");
    const content = await app.request(`https://01arz3ndektsv4rrffq69g5fav.${BASE}/page`);
    expect(content.headers.get("x-frame-options")).toBeNull();
    expect(content.headers.get("content-security-policy")).toBeNull();
    expect(content.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("securityHeaders in the app", () => {
  const apps: ReturnType<typeof createShelfApp>[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map(async (app) => await app.lifecycle.teardown()));
  });

  function boot() {
    const app = createShelfApp({
      database: makeDatabase().db,
      storage: makeStorage().storage,
      logger: pino({ level: "silent" }),
      auth: stubAuth({ id: "u1", email: "a@example.com", name: "Ada", role: "admin" }),
      config: { secret: "security-headers-secret-0123456789" },
    });
    apps.push(app);
    return app;
  }

  it("sends the frame policy on a portal page and nosniff on every answer", async () => {
    const app = boot();
    await app.lifecycle.setup();
    const page = await app.request("/");
    expect(page.headers.get("content-type")).toContain("text/html");
    for (const [name, value] of Object.entries(FRAME_HEADERS)) {
      expect(page.headers.get(name)).toContain(value);
    }
    const paths = ["/api/v1/health", "/api/v1/projects/nope", "/no-such-page"];
    const responses = await Promise.all(paths.map(async (path) => await app.request(path)));
    for (const response of responses) {
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });
});
