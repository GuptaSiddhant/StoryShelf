/**
 * The response headers of every portal page, in both hosting modes (threat model, C3 ranking): each
 * answer carries `nosniff`, and each HTML page carries the frame policy, so no portal page can be
 * framed by another site. The pages come from the route table, so a new page is checked as soon as
 * it is classified.
 */
import { ProjectModel } from "@storyshelf/core/models";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { PAGE_ROUTE_CLASSES } from "../routes/page-routes.ts";
import { stubAuth } from "../stub-auth.ts";
import { stubRunner } from "../test-runner.ts";
import { FRAME_HEADERS } from "./security-headers.ts";

const BASE = "shelf.example.com";
const PORTAL = `https://${BASE}`;
const ADMIN = { id: "u1", email: "a@example.com", name: "Ada", role: "admin" as const };

/** Routes that serve published files, or redirect to them: they keep their own headers (ADR 0051). */
const PUBLISHED = /^GET \/(?:_[rs]?(?:\/|$)|projects\/:slug\/storybook(?:\/|$))/u;

/** Every portal page a browser can open. */
function portalPages(): string[] {
  return Object.keys(PAGE_ROUTE_CLASSES).filter(
    (key) => key.startsWith("GET ") && !PUBLISHED.test(key),
  );
}

async function boot(mode: "trusted" | "subdomain") {
  const { db } = makeDatabase();
  const project = await new ProjectModel(db).create({ name: "Alpha", gitRepository: "acme/alpha" });
  const app = createShelfApp({
    database: db,
    storage: makeStorage().storage,
    auth: stubAuth(ADMIN, { hostSessionCookie: true }),
    testing: { runner: stubRunner() },
    logger: pino({ level: "silent" }),
    config: {
      secret: "portal-headers-secret-portal-headers",
      publicBaseUrl: PORTAL,
      ...(mode === "subdomain" ? { storybookHosting: { mode, baseDomain: BASE } } : {}),
    },
  });
  return { app, slug: project.slug };
}

const SESSION = { cookie: "__Host-storyshelf_session=s; __Secure-storyshelf_session=s" };

describe.each(["trusted", "subdomain"] as const)("portal page headers in %s mode", (mode) => {
  it("sends nosniff on every page, and the frame policy on every HTML page", async () => {
    const { app, slug } = await boot(mode);
    const pages = portalPages();
    expect(pages.length).toBeGreaterThan(60);
    const missing: string[] = [];
    let html = 0;
    for (const key of pages) {
      const path = (key.split(" ")[1] ?? "")
        .replace(":slug", slug)
        .replaceAll(/:[a-zA-Z]+/gu, "x")
        .replaceAll("*", "x");
      // oxlint-disable-next-line eslint/no-await-in-loop -- one page at a time keeps failures readable
      const response = await app.request(`${PORTAL}${path}`, { headers: SESSION });
      // oxlint-disable-next-line eslint/no-await-in-loop -- same
      await response.body?.cancel();
      const headers = response.headers;
      if (headers.get("x-content-type-options") !== "nosniff") {
        missing.push(`${key}: nosniff`);
      }
      if (!(headers.get("content-type") ?? "").startsWith("text/html")) {
        continue;
      }
      html += 1;
      if (
        !(headers.get("content-security-policy") ?? "").includes(
          FRAME_HEADERS["content-security-policy"],
        )
      ) {
        missing.push(`${key}: frame-ancestors`);
      }
      if (headers.get("x-frame-options") !== FRAME_HEADERS["x-frame-options"]) {
        missing.push(`${key}: x-frame-options`);
      }
    }
    expect(missing).toEqual([]);
    // Not a vacuous pass: most pages answer HTML to a signed-in site admin.
    expect(html).toBeGreaterThan(30);
  });

  it("keeps no-store on the pages that show a user's own sessions and the server's settings", async () => {
    const { app } = await boot(mode);
    for (const path of ["/profile", "/admin"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- two pages
      const response = await app.request(`${PORTAL}${path}`, { headers: SESSION });
      expect(response.status, path).toBe(200);
      expect(response.headers.get("cache-control"), path).toBe("no-store");
    }
  });
});
