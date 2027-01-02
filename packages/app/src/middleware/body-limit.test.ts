import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  BODY_TOO_LARGE_MESSAGE,
  DEFAULT_BODY_BYTES,
  MIN_CONTENT_BODY_BYTES,
  REPORT_BODY_BYTES,
  requestBodyLimit,
} from "./body-limit.ts";

const MIB = 1024 * 1024;
const DEDUP = "/api/v1/projects/p/builds/b/dedup";
const CONTENT = "/api/v1/projects/p/builds/b/content";
const ZIP = "/api/v1/projects/p/builds/b/zip";

/** Read the whole body and say how long it was. */
const length = async (request: Request): Promise<string> =>
  String((await request.arrayBuffer()).byteLength);

function app(maxUploadBytes?: number): Hono {
  const router = new Hono();
  router.use("*", requestBodyLimit({ maxUploadBytes }));
  router.post("/form", async (c) => c.text(await length(c.req.raw)));
  router.post("/swallows", async (c) => {
    await c.req.json().catch(() => null);
    return c.text("carried on", 400);
  });
  router.post("/unread", (c) => c.text("not read"));
  router.post("/api/v1/projects/:slug/builds/:buildId/dedup", async (c) =>
    c.text(await length(c.req.raw)),
  );
  router.post("/api/v1/projects/:slug/builds/:buildId/content", (c) => c.text("ok"));
  router.put("/api/v1/projects/:slug/builds/:buildId/zip", async (c) =>
    c.text(await length(c.req.raw)),
  );
  return router;
}

/** A body of `bytes` that names no length, and how many chunks were asked of it. */
function chunked(bytes: number): { body: ReadableStream<Uint8Array>; pulls: () => number } {
  let left = bytes;
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller): void {
        pulls += 1;
        const size = Math.min(left, 64 * 1024);
        left -= size;
        if (size === 0) controller.close();
        else controller.enqueue(new Uint8Array(size));
      },
    },
    { highWaterMark: 0 },
  );
  return { body, pulls: () => pulls };
}

const post = (body: BodyInit, headers: Record<string, string> = {}): RequestInit =>
  ({ method: "POST", body, headers, duplex: "half" }) as RequestInit;

const declaring = (bytes: number, method = "POST"): RequestInit => ({
  method,
  body: "x",
  headers: { "content-length": String(bytes) },
});

describe("requestBodyLimit", () => {
  it("passes a body at the limit, with and without a length", async () => {
    const fixed = await app().request("/form", post(new Uint8Array(DEFAULT_BODY_BYTES)));
    await expect(fixed.text()).resolves.toBe(String(DEFAULT_BODY_BYTES));
    const streamed = await app().request("/form", post(chunked(DEFAULT_BODY_BYTES).body));
    await expect(streamed.text()).resolves.toBe(String(DEFAULT_BODY_BYTES));
  });

  it("refuses a declared length over the limit without running the route", async () => {
    const answer = await app().request("/unread", declaring(DEFAULT_BODY_BYTES + 1));
    expect(answer.status).toBe(413);
    await expect(answer.text()).resolves.toBe(BODY_TOO_LARGE_MESSAGE);
  });

  it("refuses a body with no length once it passes the limit, and stops reading it", async () => {
    const source = chunked(64 * MIB);
    const answer = await app().request("/form", post(source.body));
    expect(answer.status).toBe(413);
    await expect(answer.text()).resolves.toBe(BODY_TOO_LARGE_MESSAGE);
    expect(source.pulls()).toBeLessThan(20);
  });

  it("answers 413 even when the route caught the failed read", async () => {
    const answer = await app().request("/swallows", post(chunked(2 * MIB).body));
    expect(answer.status).toBe(413);
    await expect(answer.text()).resolves.toBe(BODY_TOO_LARGE_MESSAGE);
  });

  it("reads nothing of a body the route never reads", async () => {
    const source = chunked(64 * MIB);
    await app().request("/unread", post(source.body));
    expect(source.pulls()).toBe(0);
  });

  it("allows a build report more", async () => {
    const answer = await app().request(DEDUP, post(new Uint8Array(2 * MIB)));
    expect(answer.status).toBe(200);
    expect((await app().request(DEDUP, declaring(REPORT_BODY_BYTES + 1))).status).toBe(413);
  });

  it.each([
    ["the default", undefined, 512 * MIB],
    ["a smaller maxUploadBytes", 100 * MIB, 100 * MIB],
    ["a maxUploadBytes under one CLI batch", MIB, MIN_CONTENT_BODY_BYTES],
  ])("holds /content to %s", async (_name, maxUploadBytes, limit) => {
    const router = app(maxUploadBytes);
    expect((await router.request(CONTENT, declaring(limit))).status).toBe(200);
    expect((await router.request(CONTENT, declaring(limit + 1))).status).toBe(413);
  });

  it("leaves a route that limits itself alone", async () => {
    const answer = await app().request(ZIP, {
      ...post(chunked(64 * MIB).body),
      method: "PUT",
    });
    await expect(answer.text()).resolves.toBe(String(64 * MIB));
  });
});
