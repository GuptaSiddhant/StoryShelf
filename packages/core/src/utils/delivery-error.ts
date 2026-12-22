/**
 * The text of a failed delivery to a git host, chat channel or webhook, as it may be stored on a
 * channel row or in the delivery log and shown in settings. An HTTP failure is its status alone
 * (`HTTP 502`): the answer's body belongs to the receiving host and is kept out of stored text,
 * as tracing already does (`spanException`). Every other error keeps its message; callers still
 * redact and cap it.
 */
import { HttpError } from "./http.ts";

/** `HTTP <status>: <body>`, the message every `HttpError` carries. */
const HTTP_FAILURE = /^HTTP (?<status>\d{3}):/u;

/**
 * The storable text of a delivery failure: `HTTP <status>` for an `HttpError` or its message (a
 * job's stored error is the message), otherwise the error's message or the value as text.
 */
export function deliveryFailureText(error: unknown): string {
  if (error instanceof HttpError) {
    return `HTTP ${String(error.status)}`;
  }
  const raw = error instanceof Error ? error.message : String(error);
  const status = HTTP_FAILURE.exec(raw)?.groups?.["status"];
  return status === undefined ? raw : `HTTP ${status}`;
}
