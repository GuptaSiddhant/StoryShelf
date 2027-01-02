import type { Logger } from "pino";
import { emitAttemptLog, type AttemptLogRecorder } from "../models/capture-attempt.ts";
import type { CaptureLogLevel } from "../schema/capture-attempt.ts";
import { failureDetail } from "../utils/error-text.ts";
import { redactSecrets } from "../utils/redact.ts";

/** Longest error text recorded on an attempt-log line. */
const ERROR_TEXT_MAX = 500;

/** Mirrored levels; `debug` stays in pino only so attempt logs keep the signal. */
const MIRRORED_LEVELS = ["info", "warn", "error"] as const;

/** A logger that also records `info`/`warn`/`error` lines on the build attempt. */
export interface AttemptMirror {
  /** Logger to hand to a runner: same as the original, plus attempt-log recording. */
  logger: Logger;
  /** Record one line on the attempt (and in pino); serialized with the mirrored lines. */
  log(level: CaptureLogLevel, message: string, fields?: Record<string, unknown>): void;
  /**
   * Wait for the recorded lines to be written. Throws the first write's failure, if one failed: the
   * lines after it were not written. Every run that made a mirror must call it, however it ends.
   */
  flush(): Promise<void>;
}

/**
 * Mirror a logger's `info`/`warn`/`error` lines onto the attempt log.
 *
 * Writes go through one promise chain: `capture_logs` numbers lines with a
 * read-then-insert, so concurrent appends (parallel pages failing at once)
 * would collide on `seq`. With no recorder the logger is returned unchanged.
 *
 * Nobody waits for a line when it is logged, so a failed write is kept for `flush` to throw: the
 * chain itself never rejects.
 */
export function mirrorAttemptLog(
  logger: Logger | undefined,
  record: AttemptLogRecorder | undefined,
  /** Optionally re-level a recorded line (pino keeps the original level). */
  levelFor: (level: CaptureLogLevel, fields?: Record<string, unknown>) => CaptureLogLevel = (
    level,
  ) => level,
): AttemptMirror {
  let chain: Promise<void> = Promise.resolve();
  let failure: { error: unknown } | undefined;
  const enqueue = (level: CaptureLogLevel, message: string, fields?: unknown): void => {
    if (!record) return;
    const recorded = levelFor(level, fields as Record<string, unknown> | undefined);
    chain = chain.then(async () => {
      if (failure) return;
      try {
        await emitAttemptLog(record, logger, recorded, message, fields);
      } catch (error) {
        failure = { error };
      }
    });
  };
  const base = logger ?? silentLogger();
  const mirrored = new Proxy(base, {
    get(target, property, receiver): unknown {
      const level = MIRRORED_LEVELS.find((name) => name === property);
      if (!level) return Reflect.get(target, property, receiver);
      return (first: unknown, second?: unknown, ...rest: unknown[]): void => {
        const args = [first, second, ...rest];
        while (args.length > 1 && args.at(-1) === undefined) args.pop();
        Reflect.apply(target[level], target, args);
        const [fields, message] = parseArgs(first, second);
        enqueue(level, message, fields);
      };
    },
  });
  return {
    logger: mirrored,
    log: (level, message, fields) => {
      base[level](fields ?? {}, message);
      enqueue(level, message, fields === undefined ? undefined : plainFields(fields));
    },
    flush: async () => {
      await chain;
      if (failure) throw failure.error;
    },
  };
}

/** pino call shapes: `(fields, message)` or `(message)`. */
function parseArgs(first: unknown, second: unknown): [Record<string, unknown> | undefined, string] {
  if (typeof first === "string") return [undefined, first];
  const fields = first && typeof first === "object" ? plainFields(first) : undefined;
  return [fields, typeof second === "string" ? second : ""];
}

/**
 * JSON-safe copy: whatever sits under `err` (an `Error`, or the detail a runner built) becomes the
 * redacted, capped `{ name, message, step?, causes? }` that a render failure stores; a text is
 * redacted and capped.
 */
function plainFields(fields: object): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...fields };
  const err = copy["err"];
  if (typeof err === "string") copy["err"] = redactSecrets(err).slice(0, ERROR_TEXT_MAX);
  else if (err instanceof Error || isFailureLike(err)) copy["err"] = failureDetail(err);
  return copy;
}

/** A failure a runner already built: an object with a text `name` and `message`. */
function isFailureLike(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { name, message } = value as Record<string, unknown>;
  return typeof name === "string" && typeof message === "string";
}

function noop(): void {}

/** Stand-in when no logger was configured, so callers can log unconditionally. */
function silentLogger(): Logger {
  const stub: Record<string, unknown> = { info: noop, warn: noop, error: noop, debug: noop };
  stub["child"] = (): unknown => stub;
  return stub as unknown as Logger;
}
