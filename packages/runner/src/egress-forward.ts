/**
 * Plain-`http` requests through the capture browser's egress proxy (`egress-proxy.ts`). A request to
 * the build's own origin (the runner's loopback static server) is forwarded to it as it is. Every
 * other `http` request is fetched with `guardedFetch` (the outbound guard: the checked address
 * pinned, each redirect checked again), which allows plain `http` only for an operator-listed
 * host; anything it refuses answers `403`. Bodies and encodings pass through untouched.
 */
import { guardedFetch } from "@storyshelf/core/utils";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";

/** The fetch a guarded request goes through; `guardedFetch` outside tests. */
export type GuardFetch = typeof guardedFetch;

/** How long one guarded request may take. */
export const FORWARD_TIMEOUT_MS = 30_000;

/** Connection-level headers, never copied between the browser and a host. */
export const HOP_HEADERS: ReadonlySet<string> = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** Answer one proxied `http` request: the build's own origin directly, anything else guarded. */
export async function forwardRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: { own: string; fetcher?: GuardFetch },
): Promise<void> {
  const target = absoluteUrl(request.url);
  if (target === null) {
    refuse(response, 400);
    return;
  }
  if (target.origin === options.own) {
    passThrough(request, response, target);
    return;
  }
  await guarded(request, response, target, options.fetcher ?? guardedFetch);
}

/** The absolute-form target a proxy request names, or null for anything else. */
export function absoluteUrl(raw: string | undefined): URL | null {
  try {
    const url = new URL(raw ?? "");
    return url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** The request's headers without connection-level ones, one value per name. */
export function forwardedHeaders(headers: IncomingMessage["headers"]): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_HEADERS.has(name) && name !== "host") {
      kept[name] = Array.isArray(value) ? value.join(", ") : value;
    }
  }
  return kept;
}

function passThrough(request: IncomingMessage, response: ServerResponse, target: URL): void {
  const upstream = http.request(
    {
      host: target.hostname,
      port: target.port,
      method: request.method,
      path: `${target.pathname}${target.search}`,
      headers: { ...forwardedHeaders(request.headers), host: target.host },
    },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    },
  );
  upstream.on("error", () => {
    refuse(response, 502);
  });
  request.pipe(upstream);
}

async function guarded(
  request: IncomingMessage,
  response: ServerResponse,
  target: URL,
  fetcher: GuardFetch,
): Promise<void> {
  try {
    const body = await bodyOf(request);
    const answer = await fetcher(target.href, {
      method: request.method ?? "GET",
      headers: forwardedHeaders(request.headers),
      ...(body.length > 0 ? { body: new Uint8Array(body) } : {}),
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    const raw = [...answer.headers].filter(([name]) => !HOP_HEADERS.has(name)).flat();
    response.writeHead(answer.status, raw);
    if (answer.body) Readable.fromWeb(answer.body as never).pipe(response);
    else response.end();
  } catch {
    refuse(response, 403);
  }
}

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function refuse(response: ServerResponse, status: number): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(status, { "content-type": "text/plain", connection: "close" });
  response.end(http.STATUS_CODES[status]);
}
