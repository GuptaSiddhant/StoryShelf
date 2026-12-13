/**
 * The egress proxy in a real browser (gated by `RUN_INTEGRATION=1`): a page served from the build's
 * static server loads its own files through the proxy, while its requests to another loopback
 * service, made by the page, by its service worker or over a WebSocket, never arrive. The same page
 * without the proxy reaches that service, so the test sees the traffic it asserts is absent.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEgressProxy, type EgressProxy } from "./egress-proxy.ts";
import { createStaticServer, type StaticServer } from "./static-server.ts";

const PAGE = (other: string): string => `<!doctype html><title>egress</title>
<script>
  window.results = {};
  async function attempt(name, run) {
    try { window.results[name] = await run(); } catch (error) { window.results[name] = "blocked"; }
  }
  window.run = async () => {
    await attempt("own", async () => (await fetch("./own.txt")).text());
    await attempt("page", async () => (await fetch("${other}/from-page")).text());
    await attempt("socket", () => new Promise((resolve) => {
      const socket = new WebSocket("${other.replace("http", "ws")}/from-socket");
      socket.onopen = () => resolve("open");
      socket.onerror = () => resolve("blocked");
    }));
    const registration = await navigator.serviceWorker.register("./sw.js");
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve));
    }
    await attempt("worker", async () => (await fetch("./probe")).text());
    await registration.unregister();
    return window.results;
  };
</script>`;

const WORKER = (other: string): string => `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (new URL(event.request.url).pathname.endsWith("/probe")) {
    event.respondWith(fetch("${other}/from-worker").then((r) => r.text()).catch(() => "blocked")
      .then((text) => new Response(text)));
  }
});`;

describe.skipIf(process.env["RUN_INTEGRATION"] !== "1")("the egress proxy in a browser", () => {
  let browser: Browser;
  let dir = "";
  let build: StaticServer;
  let other: http.Server;
  let otherOrigin = "";
  const seen: string[] = [];

  beforeAll(async () => {
    other = http.createServer((request, response) => {
      seen.push(request.url ?? "");
      response.writeHead(200, { "access-control-allow-origin": "*" });
      response.end("reached");
    });
    other.on("upgrade", (request, socket) => {
      seen.push(`upgrade ${request.url ?? ""}`);
      socket.destroy();
    });
    await new Promise<void>((resolve) => {
      other.listen(0, "127.0.0.1", resolve);
    });
    otherOrigin = `http://127.0.0.1:${String((other.address() as AddressInfo).port)}`;
    dir = await mkdtemp(join(tmpdir(), "storyshelf-egress-"));
    await writeFile(join(dir, "index.html"), PAGE(otherOrigin));
    await writeFile(join(dir, "sw.js"), WORKER(otherOrigin));
    await writeFile(join(dir, "own.txt"), "own file");
    build = await createStaticServer(dir);
    const { chromium } = await import("playwright-core");
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser.close();
    await build.close();
    other.closeAllConnections();
    other.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function visit(proxy?: EgressProxy): Promise<Record<string, string>> {
    const context = await browser.newContext(proxy ? { proxy: proxy.proxy } : {});
    try {
      const page = await context.newPage();
      await page.goto(`${build.url}/index.html`);
      return await page.evaluate(
        async () =>
          await (globalThis as unknown as { run: () => Promise<Record<string, string>> }).run(),
      );
    } finally {
      await context.close();
    }
  }

  it("reaches the other service without the proxy (the control)", async () => {
    seen.length = 0;
    const results = await visit();
    expect(results["own"]).toBe("own file");
    expect(results["page"]).toBe("reached");
    expect(results["worker"]).toBe("reached");
    expect(seen).toEqual(
      expect.arrayContaining(["/from-page", "/from-worker", "upgrade /from-socket"]),
    );
  }, 60_000);

  it("loads the build's own files and keeps page, worker and socket traffic away from it", async () => {
    const proxy = await startEgressProxy({ base: build.url });
    try {
      seen.length = 0;
      const results = await visit(proxy);
      expect(results).toEqual({
        own: "own file",
        page: "blocked",
        socket: "blocked",
        worker: "blocked",
      });
      expect(seen).toEqual([]);
    } finally {
      await proxy.close();
    }
  }, 60_000);
});
