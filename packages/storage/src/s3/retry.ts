/**
 * Retry an S3 answer of 408 Request Timeout like any other transient error.
 *
 * The SDK's standard retry strategy retries 500/502/503/504 and errors named `RequestTimeout`, but a
 * 408 on a request with no response body (`HeadObject`) is deserialized as `Unknown`, so it fails on
 * the first attempt. Tigris answers 408 now and then; marking the error `$retryable` lets the
 * client's own retry strategy (attempts, backoff, retry quota) handle it.
 */
import type { S3Client } from "@aws-sdk/client-s3";

/** HTTP 408 Request Timeout. */
export const REQUEST_TIMEOUT_STATUS = 408;

/** The middleware's name on the client stack, so adding it twice is a no-op. */
export const REQUEST_TIMEOUT_RETRY_MIDDLEWARE = "storyshelfRetryRequestTimeout";

/** Mark an S3 error retryable when the server answered 408; anything else is left alone. */
export function markRequestTimeoutRetryable(error: unknown): void {
  if (typeof error !== "object" || error === null) return;
  const candidate = error as {
    $metadata?: { httpStatusCode?: number };
    $retryable?: { throttling?: boolean };
  };
  if (candidate.$metadata?.httpStatusCode !== REQUEST_TIMEOUT_STATUS) return;
  candidate.$retryable ??= { throttling: false };
}

/**
 * Add the 408 marking to a client the storage adapter built itself. It sits in the deserialize step,
 * inside the retry middleware, so the retry strategy sees the marked error.
 */
export function retryRequestTimeouts(client: S3Client): void {
  client.middlewareStack.add(markRequestTimeouts, {
    step: "deserialize",
    name: REQUEST_TIMEOUT_RETRY_MIDDLEWARE,
    priority: "high",
    override: true,
  });
}

/** Rethrow every error, marking a 408 retryable on the way. */
const markRequestTimeouts: Parameters<S3Client["middlewareStack"]["add"]>[0] =
  (next) => async (args) => {
    try {
      return await next(args);
    } catch (error) {
      markRequestTimeoutRetryable(error);
      throw error;
    }
  };
