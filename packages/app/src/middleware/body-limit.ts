/**
 * One request body limit for every route (#1735). A route gets the small default without saying
 * anything; the few that take more are rows of `ROUTE_LIMITS`, found through the route Hono matched.
 * `content-length` is refused up front, and the bytes are counted as they are read, so a body that
 * names no length is held to the same limit. Nothing is read or buffered here.
 */
import type { ShelfConfig } from "@storyshelf/core/config";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { matchedRoutes } from "hono/route";
import { importByteLimit } from "../routers/baselines.handlers.ts";

const MIB = 1024 * 1024;

/** Forms, pages and every JSON call not listed below. */
export const DEFAULT_BODY_BYTES = MIB;

/**
 * What the CLI reports about a whole build in one JSON body: for 20,000 files or stories this
 * leaves over 1.6 KB an entry, several times what a path and a hash take.
 */
export const REPORT_BODY_BYTES = 32 * MIB;

/**
 * `/content` never goes below one CLI batch (16 MiB of files and the multipart framing), so a
 * `maxUploadBytes` set for smaller zips does not stop file-by-file uploads.
 */
export const MIN_CONTENT_BODY_BYTES = 17 * MIB;

export const BODY_TOO_LARGE_MESSAGE = "Request body too large";

/** `own`: the handler streams the body and enforces its own limit. */
type RouteLimit = "content" | "own" | "report";

const BUILDS = "/api/v1/projects/:slug/builds";

/** The routes that take more than the default, keyed `METHOD /hono-pattern`. */
export const ROUTE_LIMITS: Readonly<Record<string, RouteLimit>> = {
  [`PUT ${BUILDS}/:buildId/zip`]: "own",
  "POST /api/v1/projects/:slug/baselines/import": "own",
  [`POST ${BUILDS}/:buildId/content`]: "content",
  [`POST ${BUILDS}/:buildId/dedup`]: "report",
  [`POST ${BUILDS}/:buildId/manifest`]: "report",
  [`POST ${BUILDS}/:buildId/affected`]: "report",
  [`POST ${BUILDS}/:buildId/usage`]: "report",
  [`POST ${BUILDS}/skipped`]: "report",
};

function routeLimitOf(c: Context): RouteLimit | undefined {
  for (const route of matchedRoutes(c)) {
    const limit = ROUTE_LIMITS[`${route.method} ${route.path}`];
    if (limit !== undefined) return limit;
  }
  return undefined;
}

/** The most bytes this request's body may hold; undefined where the handler limits it itself. */
function maxBytesOf(c: Context, config: ShelfConfig): number | undefined {
  const limit = routeLimitOf(c);
  if (limit === "own") return undefined;
  if (limit === "content") return Math.max(importByteLimit(config), MIN_CONTENT_BODY_BYTES);
  return limit === "report" ? REPORT_BODY_BYTES : DEFAULT_BODY_BYTES;
}

function tooLarge(): HTTPException {
  return new HTTPException(413, { message: BODY_TOO_LARGE_MESSAGE });
}

/**
 * The request with its body counted as it is read. Past `maxBytes` the read fails and no more is
 * asked of the source, which is left open: cancelling it would close the connection before the
 * answer is sent.
 */
function counted(
  request: Request,
  maxBytes: number,
): { request: Request; exceeded: () => boolean } {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let seen = 0;
  const source = request.body as ReadableStream<Uint8Array>;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller): Promise<void> {
        reader ??= source.getReader();
        const next = await reader.read();
        if (next.done) {
          controller.close();
          return;
        }
        seen += next.value.byteLength;
        if (seen > maxBytes) {
          controller.error(tooLarge());
          return;
        }
        controller.enqueue(next.value);
      },
    },
    // Nothing is read until something reads the body, so a refused caller's body stays unread.
    { highWaterMark: 0 },
  );
  return {
    request: new Request(request, { body, duplex: "half" } as RequestInit),
    exceeded: () => seen > maxBytes,
  };
}

/** Run the rest of the app on a counted body, and answer 413 if reading it passed the limit. */
async function runCounted(c: Context, next: Next, maxBytes: number): Promise<void> {
  const body = counted(c.req.raw, maxBytes);
  c.req.raw = body.request;
  await next();
  if (!body.exceeded()) return;
  // Whatever the reader made of the failed read (a 400, say), the answer is the 413. The old
  // answer is dropped first, or its length and encoding would carry over to the new one.
  c.res = undefined;
  throw tooLarge();
}

/** Mount for every path, before anything that reads a body. */
export function requestBodyLimit(config: ShelfConfig) {
  return async (c: Context, next: Next): Promise<void> => {
    const maxBytes = maxBytesOf(c, config);
    if (maxBytes !== undefined && Number(c.req.header("content-length") ?? 0) > maxBytes) {
      throw tooLarge();
    }
    await (maxBytes === undefined || !c.req.raw.body ? next() : runCounted(c, next, maxBytes));
  };
}
