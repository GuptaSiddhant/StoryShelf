import { redactSecrets, redactUrlForLog } from "@storyshelf/common/redact";
import pino from "pino";

/**
 * Pino's error serializer, with secrets scrubbed from everything it copies: the message and stack
 * (a runner's error can quote the signed Storybook URL it failed to open, ADR 0007 decision 5), and
 * the fields an error carries beside them, such as an `HttpError`'s `body`, an `AggregateError`'s
 * `aggregateErrors` or the `input` of an invalid URL.
 */
export function redactedError(err: unknown): unknown {
  return redactValue(pino.stdSerializers.err(err as Error), 0, new Set());
}

/** Levels of nested fields kept; anything deeper is cut. */
const MAX_DEPTH = 6;
const REDACTED = "[redacted]";

/** Field names whose value is a credential whatever it looks like. */
const SECRET_FIELD =
  /^(?:(?:proxy-)?authorization|(?:set-)?cookie|x-api-key|private-token|password|passwd|secret|token)$/iu;

function redactValue(value: unknown, depth: number, above: ReadonlySet<object>): unknown {
  if (typeof value === "string") {
    return redactSecrets(value);
  }
  // A value with its own JSON form (a Date, a Buffer) keeps it.
  if (typeof value !== "object" || value === null || "toJSON" in value) {
    return value;
  }
  if (depth >= MAX_DEPTH || above.has(value)) {
    return "[truncated]";
  }
  const within = new Set(above).add(value);
  return Array.isArray(value)
    ? value.map((item: unknown) => redactValue(item, depth + 1, within))
    : redactFields(value as Record<string, unknown>, depth, within);
}

function redactFields(
  fields: Record<string, unknown>,
  depth: number,
  within: ReadonlySet<object>,
): Record<string, unknown> {
  const invalidUrl = fields["code"] === "ERR_INVALID_URL";
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => {
      if (invalidUrl && typeof value === "string" && (name === "input" || name === "base")) {
        return [name, redactUrlForLog(value)];
      }
      const secret = SECRET_FIELD.test(name) && value !== null && value !== undefined;
      return [name, secret ? REDACTED : redactValue(value, depth + 1, within)];
    }),
  );
}
