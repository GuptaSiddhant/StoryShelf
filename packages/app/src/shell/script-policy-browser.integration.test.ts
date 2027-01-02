/**
 * Real-browser check of the script policy (#1679), gated by RUN_INTEGRATION=1: the portal's pages
 * load and their scripts run with no policy violation, through full loads, HTMX swaps and Back, and
 * a script injected into a swapped answer does not run.
 */
import { serve } from "@hono/node-server";
import { makeStorage } from "@storyshelf/core/test-helpers";
import { contentKey, storybookDir } from "@storyshelf/core/utils";
import { createHash } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { pino } from "pino";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { seedStoryDatabase } from "../stories-fixtures/database.ts";
import { BUILD_MAIN, BUILD_REVIEW, project } from "../stories-fixtures/dataset.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { stubRunner } from "../test-runner.ts";

const ADMIN = { id: "u1", email: "a@example.com", name: "Ada", role: "admin" as const };
const PROJECT = `/projects/${project.slug}`;
const DIFF = `${PROJECT}/builds/${BUILD_REVIEW}/diff`;
const LISTEN = `window.__violations = [];
  document.addEventListener("securitypolicyviolation", (event) =>
    window.__violations.push(event.violatedDirective + " " + event.blockedURI + " " + event.sample));`;

interface Portal {
  base: string;
  server: Server;
}

/** The populated project, served to `user` on a loopback port. */
async function portal(user: typeof ADMIN | null): Promise<Portal> {
  const { db } = await seedStoryDatabase("populated");
  const { storage } = makeStorage();
  const file = "<!doctype html><title>frame</title>";
  const hash = createHash("sha256").update(file).digest("hex");
  await storage.write(contentKey(hash), Buffer.from(file));
  await storage.write(
    `${storybookDir(project.id, BUILD_MAIN)}/manifest.json`,
    Buffer.from(JSON.stringify({ "index.html": hash, "iframe.html": hash })),
  );
  const app = createShelfApp({
    database: db,
    storage,
    auth: stubAuth(user, {
      loginMethods: () => [
        { kind: "password", id: "password", label: "Password" },
        { kind: "passkey", id: "passkey", label: "Passkey" },
      ],
      passkeysEnabled: () => true,
    }),
    testing: { runner: stubRunner() },
    logger: pino({ level: "silent" }),
    config: { secret: "script-policy-browser-secret-123456" },
  });
  await app.lifecycle.setup();
  return await new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, (address) => {
      resolve({
        base: `http://127.0.0.1:${(address as AddressInfo).port}`,
        server: server as Server,
      });
    });
  });
}

describe.skipIf(process.env["RUN_INTEGRATION"] !== "1")("the script policy in a browser", () => {
  let browser: Browser;
  let signedIn: Portal;
  let signedOut: Portal;
  let page: Page;
  const refused: string[] = [];

  beforeAll(async () => {
    browser = await chromium.launch({
      args: ["--proxy-server=direct://", "--proxy-bypass-list=*"],
    });
    [signedIn, signedOut] = await Promise.all([portal(ADMIN), portal(null)]);
  });

  afterAll(async () => {
    await browser?.close();
    signedIn?.server.close();
    signedOut?.server.close();
  });

  beforeEach(async () => {
    refused.length = 0;
    page = await browser.newPage({ serviceWorkers: "block" });
    await page.addInitScript(LISTEN);
    page.on("console", (message) => {
      if (/content security policy/iu.test(message.text())) refused.push(message.text());
    });
    page.on("pageerror", (error) => refused.push(String(error)));
  });

  afterEach(async () => {
    await page.close();
  });

  /** Nothing was refused, and both the boot and the client script ran on this page. */
  async function expectClean(): Promise<void> {
    expect(await page.evaluate("window.__violations")).toEqual([]);
    expect(refused).toEqual([]);
    expect(await page.evaluate("typeof window.__ssInit")).toBe("function");
    expect(await page.evaluate("window.htmx.config.allowEval")).toBe(false);
  }

  it("runs the sign-in page's scripts, the inline passkey one included", async () => {
    await page.goto(`${signedOut.base}/auth/login`);
    await expectClean();
    await page.route("**/api/auth/passkey/**", async (route) => await route.abort());
    await page.click("[data-passkey-login]");
    await expect
      .poll(async () => await page.textContent("[data-passkey-login-status]"))
      .toContain("sign-in failed");
    await expectClean();
  });

  it.each([
    "/projects",
    `${PROJECT}/library`,
    `${PROJECT}/builds`,
    `${PROJECT}/settings/general`,
    "/profile",
    "/profile/offline",
    "/admin",
    DIFF,
  ])("loads %s with nothing refused", async (path) => {
    const response = await page.goto(`${signedIn.base}${path}`);
    expect(response?.status()).toBe(200);
    await expectClean();
  });

  it("copies the viewer's link, and pauses the Preparing page, with their own scripts", async () => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const viewer = `${PROJECT}/storybook/build/${BUILD_MAIN}/`;
    await page.goto(`${signedIn.base}${viewer}`);
    await page.click("[data-copy-url]");
    await expect.poll(async () => await page.textContent("[data-copy-url]")).toBe("Copied!");
    expect(await page.evaluate("navigator.clipboard.readText()")).toBe(`${signedIn.base}${viewer}`);
    await page.goto(`${signedIn.base}${PROJECT}/storybook/build/${BUILD_REVIEW}/`);
    await page.click("#prep-toggle");
    expect(await page.textContent("#prep-toggle")).toBe("Resume automatic check");
    expect(refused).toEqual([]);
  });

  it("swaps to the next snapshot, and goes back to a fresh page", async () => {
    await page.goto(`${signedIn.base}${DIFF}`);
    const first = page.url();
    await page.locator("a[data-snap-next]").first().click();
    await page.waitForURL((url) => url.href !== first);
    await page.waitForSelector("[data-compare][data-ready]");
    await expectClean();
    expect(await page.evaluate(`localStorage.getItem("htmx-history-cache")`)).toBeNull();
    await page.goBack();
    await page.waitForSelector("[data-compare][data-ready]");
    expect(page.url()).toBe(first);
    await expectClean();
  });

  it("runs a swapped page's own inline script, and none injected into the answer", async () => {
    await page.goto(`${signedIn.base}${DIFF}`);
    await page.route("**/pwned.js", async (route) => {
      await route.fulfill({ contentType: "text/javascript", body: "window.pwned = 'external'" });
    });
    await page.route(
      (url) => url.pathname.endsWith("/diff") && url.search !== "",
      async (route) => {
        const response = await route.fetch();
        const nonce = /'nonce-(?<nonce>[^']+)'/u.exec(
          response.headers()["content-security-policy"] ?? "",
        )?.groups?.["nonce"];
        const injected = `<script>window.pwned = "inline"</script><script src="/pwned.js"></script>
          <img src="x" onerror="window.pwned = 'handler'"><i hx-get="/" hx-trigger="load[window.pwned='filter']"></i>
          <script nonce="${nonce}">window.own = "ran"</script>`;
        await route.fulfill({
          response,
          body: (await response.text()).replace(
            /<div [^>]*id="review-canvas"[^>]*>/u,
            (canvas) => `${canvas}${injected}`,
          ),
        });
      },
    );
    await page.locator("a[data-snap-next]").first().click();
    await expect.poll(async () => await page.evaluate("window.own")).toBe("ran");
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate("window.pwned")).toBeUndefined();
  });
});
