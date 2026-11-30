/** A 408 from the S3 server is retried by the adapter's own client; other client errors are not. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createS3Storage } from "./index.ts";
import { markRequestTimeoutRetryable, REQUEST_TIMEOUT_STATUS } from "./retry.ts";

describe("markRequestTimeoutRetryable", () => {
  it("marks a 408 as retryable, not throttling", () => {
    const error = { $metadata: { httpStatusCode: REQUEST_TIMEOUT_STATUS } };
    markRequestTimeoutRetryable(error);
    expect(error).toEqual({
      $metadata: { httpStatusCode: 408 },
      $retryable: { throttling: false },
    });
  });

  it("keeps a retryable trait the SDK already set", () => {
    const error = { $metadata: { httpStatusCode: 408 }, $retryable: { throttling: true } };
    markRequestTimeoutRetryable(error);
    expect(error.$retryable).toEqual({ throttling: true });
  });

  it.each([
    ["a 403", { $metadata: { httpStatusCode: 403 } }],
    ["a 404", { $metadata: { httpStatusCode: 404 } }],
    ["an error with no metadata", new Error("boom")],
  ])("leaves %s alone", (_label, error) => {
    markRequestTimeoutRetryable(error);
    expect(error).not.toHaveProperty("$retryable");
  });

  it("ignores values that are not objects", () => {
    expect(() => {
      markRequestTimeoutRetryable(null);
      markRequestTimeoutRetryable("408");
    }).not.toThrow();
  });
});

/** A local S3 stand-in that answers each request with the next status from `statuses` (then the last). */
async function serve(
  statuses: number[],
): Promise<{ server: Server; url: string; hits: () => number }> {
  let count = 0;
  const server = createServer((_request, response) => {
    const status = statuses[Math.min(count, statuses.length - 1)] ?? 200;
    count += 1;
    response.writeHead(status, { "content-length": "0" });
    response.end();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}`, hits: () => count };
}

describe("createS3Storage - 408 Request Timeout", () => {
  let server: Server | undefined;

  beforeEach(() => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test-key");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test-secret");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => {
      if (server) server.close(() => resolve());
      else resolve();
    });
    server = undefined;
  });

  it("retries a HEAD that timed out, and answers from the next attempt", async () => {
    const stub = await serve([408, 200]);
    server = stub.server;
    const storage = createS3Storage({ bucket: "b", endpoint: stub.url, region: "auto" });
    await expect(storage.exists("p1/content/aa.png")).resolves.toBe(true);
    expect(stub.hits()).toBe(2);
  });

  it("gives up after the client's attempts when every answer is 408", async () => {
    const stub = await serve([408]);
    server = stub.server;
    const storage = createS3Storage({ bucket: "b", endpoint: stub.url, region: "auto" });
    await expect(storage.exists("p1/content/aa.png")).rejects.toMatchObject({
      $metadata: { httpStatusCode: 408 },
    });
    expect(stub.hits()).toBe(3);
  });

  it("does not retry a 403", async () => {
    const stub = await serve([403, 200]);
    server = stub.server;
    const storage = createS3Storage({ bucket: "b", endpoint: stub.url, region: "auto" });
    await expect(storage.exists("p1/content/aa.png")).rejects.toMatchObject({
      $metadata: { httpStatusCode: 403 },
    });
    expect(stub.hits()).toBe(1);
  });
});
