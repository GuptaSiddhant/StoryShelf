/**
 * Plain-`http` requests through the capture browser's egress proxy (`egress-proxy.ts`). A request to
 * the build's own origin (the runner's loopback static server) is forwarded to it as it is. Every
 * other `http` request is fetched with `guardedFetch` (the outbound guard: the checked address
 * pinned, each redirect checked again), which allows plain `http` only for an operator-listed
 * host; anything it refuses answers `403`. The destination is checked before a request body is read,
 * and a body is bounded by {@link MAX_FORWARD_BODY_BYTES} and the request's deadline. Bodies and
 * encodings pass through untouched.
 */
import { assertOutboundUrl, guardedFetch, type OutboundResolver } from "@storyshelf/core/utils";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** The fetch a guarded request goes through; `guardedFetch` outside tests. */
export type GuardFetch = typeof guardedFetch;

/** How long one guarded request may take. */
export const FORWARD_TIMEOUT_MS = 30_000;

/** The largest request body a guarded request may carry. */
export const MAX_FORWARD_BODY_BYTES = 8 * 1024 * 1024;

/** What forwarding needs: the build's own origin, and test seams for the network. */
export interface ForwardOptions {
  own: string;
  fetcher?: GuardFetch | undefined;
  resolve?: OutboundResolver | undefined;
  /** How long one guarded request may take; {@link FORWARD_TIMEOUT_MS} outside tests. */
  timeoutMs?: number | undefined;
}

/** A request body over {@link MAX_FORWARD_BODY_BYTES}. */
class BodyTooLargeError extends Error {
  constructor() {
    super("request body too large");
    this.name = "BodyTooLargeError";
  }
}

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
  options: ForwardOptions,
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
  await guarded(request, response, target, options);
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
      pipeline(answer, response).catch(() => {
        response.destroy();
      });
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
  options: ForwardOptions,
): Promise<void> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? FORWARD_TIMEOUT_MS);
  try {
    await assertOutboundUrl(target.href, options.resolve);
    const body = await bodyOf(request, signal);
    const fetcher = options.fetcher ?? guardedFetch;
    const answer = await fetcher(
      target.href,
      {
        method: request.method ?? "GET",
        headers: forwardedHeaders(request.headers),
        ...(body.length > 0 ? { body: new Uint8Array(body) } : {}),
        signal,
      },
      options.resolve,
    );
    await relay(answer, response);
  } catch (error) {
    refuse(response, error instanceof BodyTooLargeError ? 413 : 403);
  }
}

/** Send a guarded answer to the browser; a failed body stream ends in `refuse`. */
async function relay(answer: Response, response: ServerResponse): Promise<void> {
  const raw = [...answer.headers].filter(([name]) => !HOP_HEADERS.has(name)).flat();
  response.writeHead(answer.status, raw);
  if (answer.body) {
    await pipeline(Readable.fromWeb(answer.body as never), response);
  } else {
    response.end();
  }
}

/**
 * Read the request body, at most {@link MAX_FORWARD_BODY_BYTES}, before `signal` fires. A body that
 * stops arriving ends at the deadline: the abort destroys the request, which ends the read.
 */
async function bodyOf(request: IncomingMessage, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted();
  const stop = (): void => {
    request.destroy(signal.reason instanceof Error ? signal.reason : undefined);
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await collect(request);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

async function collect(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_FORWARD_BODY_BYTES) {
      throw new BodyTooLargeError();
    }
    chunks.push(chunk as Buffer);
  }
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
