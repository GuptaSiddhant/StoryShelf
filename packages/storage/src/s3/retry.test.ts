import { S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
/** A 408 from the S3 server is retried by the adapter's own client; other client errors are not. No network: the transport is faked. */
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { resolveS3Context } from "./client.ts";
import { createS3Storage } from "./index.ts";
import {
  markRequestTimeoutRetryable,
  REQUEST_TIMEOUT_RETRY_MIDDLEWARE,
  REQUEST_TIMEOUT_STATUS,
  retryRequestTimeouts,
} from "./retry.ts";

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

/**
 * A fake transport under a real `S3Client`: each request gets the next status from `statuses` (then
 * the last), with an empty body. No socket is opened; the client's own retry strategy still runs.
 */
function fakeTransport(statuses: number[]): { requestHandler: RequestHandler; hits: () => number } {
  let count = 0;
  const requestHandler: RequestHandler = {
    handle: async () => {
      const statusCode = statuses[Math.min(count, statuses.length - 1)] ?? 200;
      count += 1;
      return await Promise.resolve({
        response: { statusCode, headers: { "content-length": "0" }, body: Readable.from([]) },
      });
    },
  };
  return { requestHandler, hits: () => count };
}

type RequestHandler = NonNullable<S3ClientConfig["requestHandler"]> & {
  handle: (request: unknown) => Promise<{ response: unknown }>;
};

/** A real client on the fake transport, with the 408 middleware the adapter adds to its own client. */
function storageOn(statuses: number[]): { storage: StorageAdapter; hits: () => number } {
  const transport = fakeTransport(statuses);
  const client = new S3Client({
    region: "auto",
    endpoint: "https://s3.test",
    forcePathStyle: true,
    credentials: { accessKeyId: "test-key", secretAccessKey: "test-secret" },
    maxAttempts: 3,
    requestHandler: transport.requestHandler,
  });
  retryRequestTimeouts(client);
  return { storage: createS3Storage({ bucket: "b", client }), hits: transport.hits };
}

describe("an S3 client with retryRequestTimeouts", () => {
  it("retries a HEAD that timed out, and answers from the next attempt", async () => {
    const { storage, hits } = storageOn([408, 200]);
    await expect(storage.exists("p1/content/aa.png")).resolves.toBe(true);
    expect(hits()).toBe(2);
  });

  it("gives up after the client's 3 attempts when every answer is 408", async () => {
    const { storage, hits } = storageOn([408]);
    await expect(storage.exists("p1/content/aa.png")).rejects.toMatchObject({
      $metadata: { httpStatusCode: 408 },
    });
    expect(hits()).toBe(3);
  });

  it("does not retry a 403", async () => {
    const { storage, hits } = storageOn([403, 200]);
    await expect(storage.exists("p1/content/aa.png")).rejects.toMatchObject({
      $metadata: { httpStatusCode: 403 },
    });
    expect(hits()).toBe(1);
  });
});

/** Whether a client's middleware stack carries the 408 marking. */
function carriesTimeoutRetry(client: S3Client): boolean {
  return client.middlewareStack
    .identify()
    .some((name) => name.startsWith(REQUEST_TIMEOUT_RETRY_MIDDLEWARE));
}

describe("resolveS3Context - the 408 middleware", () => {
  it("is on the client the adapter builds itself", () => {
    const { ctx } = resolveS3Context({ bucket: "b", endpoint: "https://s3.test", region: "auto" });
    expect(carriesTimeoutRetry(ctx.client)).toBe(true);
  });

  it("is not added to a client passed in", () => {
    const client = new S3Client({ region: "auto" });
    const { ctx } = resolveS3Context({ bucket: "b", client });
    expect(carriesTimeoutRetry(ctx.client)).toBe(false);
  });
});
