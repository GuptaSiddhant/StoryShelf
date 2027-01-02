/**
 * The response headers of every portal page, in both hosting modes (threat model, C3 ranking): each
 * answer carries `nosniff`, and each HTML page carries the frame policy, so no portal page can be
 * framed by another site, and the script policy, so only the scripts the page wrote itself run. The
 * second suite reads the pages of a populated project: no script lacks the nonce, and there is no
 * inline handler (#1679). The pages come from the route table, so a new page is checked as soon as
 * it is classified.
 */
import { ProjectModel } from "@storyshelf/core/models";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { PAGE_ROUTE_CLASSES } from "../routes/page-routes.ts";
import { seedStoryDatabase } from "../stories-fixtures/database.ts";
import {
  BUILD_CAPTURING,
  BUILD_FAILED,
  BUILD_MAIN,
  BUILD_REVIEW,
  project as storyProject,
  snapshots,
} from "../stories-fixtures/dataset.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { policyNonce, refusedScripts } from "../test-page-scripts.ts";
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
  return { app: appOver(db, mode), slug: project.slug };
}

function appOver(db: ReturnType<typeof makeDatabase>["db"], mode: "trusted" | "subdomain") {
  return createShelfApp({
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
}

const SESSION = { cookie: "__Host-storyshelf_session=s; __Secure-storyshelf_session=s" };

/**
 * For the test that renders every page, one after another. Alone it takes 0.3 to 1.3 s, no page
 * standing out, but it took 2.5 to 6.1 s while a full `turbo verify` kept every core busy, past the
 * 5 s default (#1735). Five times the worst of those.
 */
const EVERY_PAGE = { timeout: 30_000 };

describe.each(["trusted", "subdomain"] as const)("portal page headers in %s mode", (mode) => {
  it(
    "sends nosniff on every page, and the frame policy on every HTML page",
    EVERY_PAGE,
    async () => {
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
        const body = await response.text();
        const headers = response.headers;
        if (headers.get("x-content-type-options") !== "nosniff") {
          missing.push(`${key}: nosniff`);
        }
        if (!(headers.get("content-type") ?? "").startsWith("text/html")) {
          continue;
        }
        html += 1;
        const nonce = policyNonce(response);
        if (nonce === undefined) {
          missing.push(`${key}: script-src`);
        }
        missing.push(...refusedScripts(body, nonce).map((found) => `${key}: ${found}`));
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
    },
  );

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

describe("the scripts of a populated project's pages", () => {
  const base = `/projects/${storyProject.slug}`;
  const review = `${base}/builds/${BUILD_REVIEW}`;
  const snapshot = snapshots.find((row) => row.buildId === BUILD_REVIEW)?.id ?? "";

  it.each([
    "/projects",
    "/profile",
    "/profile/offline",
    `${base}/library`,
    `${base}/builds`,
    `${base}/settings/general`,
    `${base}/settings/capture`,
    `${base}/jobs`,
    ...[BUILD_CAPTURING, BUILD_FAILED, BUILD_MAIN].map((id) => `${base}/builds/${id}/diff`),
    `${review}/diff`,
    `${review}/diff?snapshot=${snapshot}`,
    // The app's own page beside published files: the build has none here, so it is Preparing.
    `${base}/storybook/build/${BUILD_REVIEW}/`,
    "/no-such-page",
  ])("carry the nonce, with no inline handler: %s", async (path) => {
    const { db } = await seedStoryDatabase("populated");
    const app = appOver(db, "trusted");
    const response = await app.request(`${PORTAL}${path}`, {
      headers: { ...SESSION, accept: "text/html" },
    });
    const html = await response.text();
    expect(html).toContain("<!DOCTYPE html>");
    expect(policyNonce(response)).toBeDefined();
    expect(refusedScripts(html, policyNonce(response))).toEqual([]);
  });
});
