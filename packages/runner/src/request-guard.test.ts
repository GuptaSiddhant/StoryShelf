import type { BrowserContext, Route } from "playwright-core";
import { describe, expect, it, vi } from "vitest";
import {
  answeredHeaders,
  forwardedHeaders,
  requestDecision,
  requestGuardFor,
  type GuardFetch,
} from "./request-guard.ts";

const OWN = "http://127.0.0.1:41234";

describe("requestDecision", () => {
  it("sends the build's own files, data: and blob: URLs as they are", () => {
    expect(requestDecision(`${OWN}/iframe.html`, OWN)).toBe("continue");
    expect(requestDecision(`${OWN}/assets/a.js?v=1`, OWN)).toBe("continue");
    expect(requestDecision("data:image/png;base64,AAAA", OWN)).toBe("continue");
    expect(requestDecision(`blob:${OWN}/0b5c`, OWN)).toBe("continue");
  });

  it("fetches every other http(s) request through the outbound guard", () => {
    expect(requestDecision("https://fonts.example.com/a.woff2", OWN)).toBe("fetch");
    expect(requestDecision("http://127.0.0.1:41235/", OWN)).toBe("fetch");
    expect(requestDecision("http://localhost:41234/iframe.html", OWN)).toBe("fetch");
    expect(requestDecision("https://127.0.0.1:41234/", OWN)).toBe("fetch");
  });

  it("aborts any other scheme or an unparsable URL", () => {
    expect(requestDecision("file:///etc/hosts", OWN)).toBe("abort");
    expect(requestDecision("ftp://example.com/x", OWN)).toBe("abort");
    expect(requestDecision("not a url", OWN)).toBe("abort");
  });
});

describe("headers", () => {
  it("forwards the page's headers but asks for an unencoded body", () => {
    expect(
      forwardedHeaders({
        accept: "font/woff2",
        "accept-encoding": "gzip, br",
        host: "fonts.example.com",
        connection: "keep-alive",
        referer: `${OWN}/iframe.html`,
      }),
    ).toEqual({
      accept: "font/woff2",
      referer: `${OWN}/iframe.html`,
      "accept-encoding": "identity",
    });
  });

  it("hands the answer over without connection or encoding headers", () => {
    const headers = new Headers({
      "content-type": "font/woff2",
      "content-encoding": "gzip",
      "content-length": "10",
      "transfer-encoding": "chunked",
      "access-control-allow-origin": "*",
    });
    expect(answeredHeaders(headers)).toEqual({
      "content-type": "font/woff2",
      "access-control-allow-origin": "*",
    });
  });
});

/** A fake context that keeps the route it was given, and a route that records how it was answered. */
function fakeContext() {
  const routes: { matcher: RegExp; handler: (route: Route) => Promise<void> }[] = [];
  const sockets: RegExp[] = [];
  const context = {
    route: vi.fn(async (matcher: RegExp, handler: (route: Route) => Promise<void>) => {
      await Promise.resolve();
      routes.push({ matcher, handler });
    }),
    routeWebSocket: vi.fn(async (matcher: RegExp) => {
      await Promise.resolve();
      sockets.push(matcher);
    }),
  } as unknown as BrowserContext;
  return { context, routes, sockets };
}

function fakeRoute(url: string, method = "GET") {
  const route = {
    request: () => ({
      url: () => url,
      method: () => method,
      headers: () => ({ accept: "*/*" }),
      postDataBuffer: () => null,
    }),
    continue: vi.fn(async () => {}),
    abort: vi.fn(async () => {}),
    fulfill: vi.fn(async () => {}),
  };
  return route;
}

describe("requestGuardFor", () => {
  it("routes every URL outside the build's root and every WebSocket", async () => {
    const { context, routes, sockets } = fakeContext();
    await requestGuardFor(`${OWN}/`, vi.fn())(context);
    const matcher = routes[0]?.matcher;
    expect(matcher?.test(`${OWN}/iframe.html`)).toBe(false);
    expect(matcher?.test("https://cdn.example.com/a.png")).toBe(true);
    expect(matcher?.test("http://127.0.0.1:41234.example.com/")).toBe(true);
    expect(matcher?.test("http://127.0.0.1:4123/")).toBe(true);
    expect(sockets[0]?.test("ws://127.0.0.1:9/")).toBe(true);
    expect(sockets[0]?.test("wss://example.com/")).toBe(true);
  });

  it("answers a guarded request from the outbound guard's fetch", async () => {
    const fetcher = vi.fn<GuardFetch>(async () => {
      await Promise.resolve();
      return new Response("font-bytes", {
        status: 200,
        headers: { "content-type": "font/woff2", "content-encoding": "identity" },
      });
    });
    const { context, routes } = fakeContext();
    await requestGuardFor(OWN, fetcher)(context);
    const route = fakeRoute("https://fonts.example.com/a.woff2");
    await routes[0]?.handler(route as unknown as Route);
    expect(fetcher).toHaveBeenCalledWith(
      "https://fonts.example.com/a.woff2",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ accept: "*/*" }),
      }),
    );
    expect(route.fulfill).toHaveBeenCalledWith({
      status: 200,
      headers: { "content-type": "font/woff2" },
      body: Buffer.from("font-bytes"),
    });
    expect(route.abort).not.toHaveBeenCalled();
  });

  it("aborts a request the outbound guard refuses, and never sends it", async () => {
    const fetcher = vi.fn<GuardFetch>(async () => {
      await Promise.resolve();
      throw new Error("refused");
    });
    const { context, routes } = fakeContext();
    await requestGuardFor(OWN, fetcher)(context);
    const route = fakeRoute("http://10.0.0.5/");
    await routes[0]?.handler(route as unknown as Route);
    expect(route.abort).toHaveBeenCalledWith("blockedbyclient");
    expect(route.continue).not.toHaveBeenCalled();
    expect(route.fulfill).not.toHaveBeenCalled();
  });

  it("aborts another scheme without fetching it", async () => {
    const fetcher = vi.fn<GuardFetch>();
    const { context, routes } = fakeContext();
    await requestGuardFor(OWN, fetcher)(context);
    const route = fakeRoute("file:///etc/hosts");
    await routes[0]?.handler(route as unknown as Route);
    expect(fetcher).not.toHaveBeenCalled();
    expect(route.abort).toHaveBeenCalledWith("blockedbyclient");
  });

  it("lets a data: URL that reached the handler through unchanged", async () => {
    const { context, routes } = fakeContext();
    await requestGuardFor(OWN, vi.fn())(context);
    const route = fakeRoute("data:text/plain,hi");
    await routes[0]?.handler(route as unknown as Route);
    expect(route.continue).toHaveBeenCalled();
  });
});
