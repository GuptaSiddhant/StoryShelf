import type { BrowserName } from "@storyshelf/core/adapter/capture-runner";
/**
 * The egress proxy in a real browser (gated by `RUN_INTEGRATION=1`), once per engine launched the
 * way a local capture launches it (`launchLocal`): a page served from the build's static server
 * loads its own files through the proxy, while its requests to another loopback service, made by
 * the page, by its service worker or over a WebSocket, never arrive. The same page without the
 * proxy reaches that service, so the test sees the traffic it asserts is absent.
 */
import dgram from "node:dgram";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEgressProxy, type EgressProxy } from "./egress-proxy.ts";
import { launchLocal } from "./launch.ts";
import { createStaticServer, type StaticServer } from "./static-server.ts";

const PAGE = (other: string, stun: string): string => `<!doctype html><title>egress</title>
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
    await attempt("rtc", async () => {
      const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:${stun}" }] });
      peer.createDataChannel("probe");
      await peer.setLocalDescription(await peer.createOffer());
      await new Promise((resolve) => setTimeout(resolve, 1500));
      peer.close();
      return "tried";
    });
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

const ENGINES: readonly BrowserName[] = ["chromium", "firefox", "webkit"];

/** The host's first non-loopback IPv4 address: WebRTC does not gather candidates on loopback. */
function hostAddress(): string {
  const found = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry?.family === "IPv4" && !entry.internal);
  return found?.address ?? "127.0.0.1";
}

/** A resource `beforeAll` set up; a test only runs once it did. */
function ready<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("setup did not finish");
  return value;
}

describe.skipIf(process.env["RUN_INTEGRATION"] !== "1").each(ENGINES)(
  "the egress proxy in %s",
  (engine) => {
    let browser: Browser | undefined;
    let dir = "";
    let build: StaticServer | undefined;
    let other: http.Server | undefined;
    let otherOrigin = "";
    let udp: dgram.Socket | undefined;
    const seen: string[] = [];

    beforeAll(async () => {
      const server = http.createServer((request, response) => {
        seen.push(request.url ?? "");
        response.writeHead(200, { "access-control-allow-origin": "*" });
        response.end("reached");
      });
      server.on("upgrade", (request, socket) => {
        seen.push(`upgrade ${request.url ?? ""}`);
        socket.destroy();
      });
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
      });
      other = server;
      otherOrigin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
      const socket = dgram.createSocket("udp4");
      socket.on("message", () => {
        seen.push("udp");
      });
      await new Promise<void>((resolve) => {
        socket.bind(0, "0.0.0.0", resolve);
      });
      udp = socket;
      dir = await mkdtemp(join(tmpdir(), "storyshelf-egress-"));
      await writeFile(
        join(dir, "index.html"),
        PAGE(otherOrigin, `${hostAddress()}:${String(socket.address().port)}`),
      );
      await writeFile(join(dir, "sw.js"), WORKER(otherOrigin));
      await writeFile(join(dir, "own.txt"), "own file");
      build = await createStaticServer(dir);
      browser = await launchLocal({ target: engine, channel: undefined });
    }, 120_000);

    // Each resource is released on its own, so a failed setup still cleans up the rest.
    afterAll(async () => {
      await Promise.allSettled([
        browser?.close(),
        build?.close(),
        dir === "" ? undefined : rm(dir, { recursive: true, force: true }),
      ]);
      other?.closeAllConnections();
      other?.close();
      udp?.close();
    });

    async function visit(
      proxy?: EgressProxy,
      using: Browser = ready(browser),
    ): Promise<Record<string, string>> {
      const context = await using.newContext(proxy ? { proxy: proxy.proxy } : {});
      try {
        const page = await context.newPage();
        await page.goto(`${ready(build).url}/index.html`);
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

    // WebKit has no setting that holds WebRTC to the proxy; the deployment guide says so.
    it.skipIf(engine === "webkit")(
      "holds back the WebRTC UDP that the same engine sends with a default launch",
      async () => {
        const playwright = await import("playwright-core");
        const plain = await (
          engine === "firefox" ? playwright.firefox : playwright.chromium
        ).launch();
        try {
          seen.length = 0;
          await visit(undefined, plain);
          expect(seen).toContain("udp");
        } finally {
          await plain.close();
        }
        seen.length = 0;
        await visit();
        expect(seen).not.toContain("udp");
      },
      60_000,
    );

    it("loads the build's own files and keeps page, worker and socket traffic away from it", async () => {
      const proxy = await startEgressProxy({ base: ready(build).url });
      try {
        seen.length = 0;
        const results = await visit(proxy);
        expect(results).toEqual({
          own: "own file",
          page: "blocked",
          rtc: "tried",
          socket: "blocked",
          worker: "blocked",
        });
        // WebRTC's UDP is held to the proxy in Chromium and Firefox; WebKit has no such setting.
        expect(engine === "webkit" ? seen.filter((hit) => hit !== "udp") : seen).toEqual([]);
      } finally {
        await proxy.close();
      }
    }, 60_000);
  },
);
