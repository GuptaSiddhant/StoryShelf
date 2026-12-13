/**
 * The network policy of a local capture browser (TB5 in docs/security/threat-model.md). A story may
 * load the build's own files from the static server's origin, and `data:` and `blob:` URLs, as the
 * browser would. Every other `http(s)` request is fetched by the runner through the outbound guard
 * (`guardedFetch`: public addresses over `https` only, the checked address pinned, each redirect
 * checked again) and answered from that, so a public CDN font or image still loads. A request the
 * guard refuses, any other scheme and every WebSocket are aborted. A remote browser is not routed
 * here: it reaches the build by its own network.
 */
import { guardedFetch } from "@storyshelf/core/utils";
import type { BrowserContext, Route } from "playwright-core";

/** Installs the policy on a browser context before any page in it navigates. */
export type ContextGuard = (context: BrowserContext) => Promise<void>;

/** What happens to one request: sent as is, fetched through the outbound guard, or aborted. */
export type RequestDecision = "continue" | "fetch" | "abort";

/** The fetch the guard answers from; `guardedFetch` outside tests. */
export type GuardFetch = typeof guardedFetch;

/** How long one request fetched through the guard may take. */
export const GUARDED_REQUEST_TIMEOUT_MS = 30_000;

/** The policy for a build served at `base` (the static server's root URL). */
export function requestGuardFor(base: string, fetcher: GuardFetch = guardedFetch): ContextGuard {
  const own = new URL(base).origin;
  return async (context) => {
    // Matched by the browser side, so the build's own requests never wait on this process.
    await context.route(notUnder(own), async (route) => {
      await handleRoute(route, own, fetcher);
    });
    await context.routeWebSocket(/^wss?:/u, async (socket) => {
      await socket.close();
    });
  };
}

/** The decision for `url` when the build is served from `own` (an origin). */
export function requestDecision(url: string, own: string): RequestDecision {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "abort";
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:" || parsed.origin === own) {
    return "continue";
  }
  return parsed.protocol === "http:" || parsed.protocol === "https:" ? "fetch" : "abort";
}

/** Every URL that is not under `own`'s root. */
function notUnder(own: string): RegExp {
  const escaped = `${own}/`.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
  return new RegExp(`^(?!${escaped})`, "u");
}

async function handleRoute(route: Route, own: string, fetcher: GuardFetch): Promise<void> {
  const decision = requestDecision(route.request().url(), own);
  if (decision === "continue") {
    await route.continue().catch(ignore);
    return;
  }
  if (decision === "fetch" && (await fulfilledThroughGuard(route, fetcher))) {
    return;
  }
  await route.abort("blockedbyclient").catch(ignore);
}

/** Fetch the request through the guard and answer the page with it; false when it was refused. */
async function fulfilledThroughGuard(route: Route, fetcher: GuardFetch): Promise<boolean> {
  const request = route.request();
  try {
    const body = request.postDataBuffer();
    const response = await fetcher(request.url(), {
      method: request.method(),
      headers: forwardedHeaders(request.headers()),
      ...(body === null ? {} : { body: new Uint8Array(body) }),
      signal: AbortSignal.timeout(GUARDED_REQUEST_TIMEOUT_MS),
    });
    await route.fulfill({
      status: response.status,
      headers: answeredHeaders(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
    return true;
  } catch {
    return false;
  }
}

/** Connection-level headers the runner sets itself, never copied from either side. */
const HOP_HEADERS = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** The page's request headers, asking for an unencoded body so the bytes pass through as they are. */
export function forwardedHeaders(headers: Record<string, string>): Record<string, string> {
  const kept = Object.entries(headers).filter(
    ([name]) => !HOP_HEADERS.has(name.toLowerCase()) && name.toLowerCase() !== "accept-encoding",
  );
  return { ...Object.fromEntries(kept), "accept-encoding": "identity" };
}

/** The answer's headers for the page: the body is handed over whole and unencoded. */
export function answeredHeaders(headers: Headers): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of headers) {
    if (!HOP_HEADERS.has(name) && name !== "content-encoding") kept[name] = value;
  }
  return kept;
}

function ignore(): void {
  // The page closed while its request was in flight; nothing is left to answer.
}
