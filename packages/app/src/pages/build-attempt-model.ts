import type { CaptureAttempt, CaptureLog } from "@storyshelf/core/schema";
import { redactSecrets } from "@storyshelf/core/utils";
import type { LogViewRow } from "../ui/components.tsx";

/** Which lines the log shows: everything, warn and error, or error only. */
export type LogFilter = "all" | "warn" | "error";

/** An attempt page renders at most this many of the newest lines; `log.txt` has them all. */
export const TAIL_LIMIT = 2000;

/** The filter a `?level=` value names; anything else is the default (all lines). */
export function parseLogFilter(value: string | undefined): LogFilter {
  return value === "warn" || value === "error" ? value : "all";
}

/** The level a filter links with, or undefined for the default. */
export function filterLevel(filter: LogFilter): "warn" | "error" | undefined {
  return filter === "all" ? undefined : filter;
}

function matches(line: CaptureLog, filter: LogFilter): boolean {
  if (filter === "error") {
    return line.level === "error";
  }
  return filter === "all" || line.level === "warn" || line.level === "error";
}

/** `2m 14s`, `12s` or `850ms`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) {
    return `${Math.max(0, Math.round(ms))}ms`;
  }
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** How long the attempt ran (`finishedAt - startedAt`); null while it has not both stamps. */
export function attemptDurationMs(attempt: CaptureAttempt): number | null {
  if (!attempt.startedAt || !attempt.finishedAt) {
    return null;
  }
  const ms = Date.parse(attempt.finishedAt) - Date.parse(attempt.startedAt);
  return Number.isNaN(ms) ? null : Math.max(0, ms);
}

/** The duration text of an attempt: "running" until it finishes, a dash text for a never-started one. */
export function attemptDurationText(attempt: CaptureAttempt): string | null {
  const ms = attemptDurationMs(attempt);
  if (ms !== null) {
    return formatDuration(ms);
  }
  return attempt.status === "running" ? "running" : null;
}

/** `+01:12.345`: the time since the attempt began. */
export function formatOffset(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const minutes = String(Math.floor(total / 60_000)).padStart(2, "0");
  const seconds = String(Math.floor((total % 60_000) / 1000)).padStart(2, "0");
  return `+${minutes}:${seconds}.${String(total % 1000).padStart(3, "0")}`;
}

const SECRET_KEY = /pass|secret|token|key|auth|credential|cookie/iu;

/** One field's value: wholly redacted when its key names a secret, never just its first word. */
function fieldValueText(key: string, value: unknown): string {
  if (SECRET_KEY.test(key)) {
    return "[redacted]";
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Stored `fields` JSON as dim `key=value` pairs, through the existing redaction. */
export function fieldsText(fields: string | null): string | null {
  if (!fields) {
    return null;
  }
  let text = fields;
  try {
    const parsed: unknown = JSON.parse(fields);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      text = Object.entries(parsed)
        .map(([key, value]) => `${key}=${fieldValueText(key, value)}`)
        .join(" ");
    }
  } catch {
    // Not JSON: show the stored text as it is.
  }
  return redactSecrets(text);
}

function startOf(attempt: CaptureAttempt): number {
  return Date.parse(attempt.startedAt ?? attempt.queuedAt);
}

function offsetOf(attempt: CaptureAttempt, line: CaptureLog): string {
  return formatOffset(Date.parse(line.createdAt) - startOf(attempt));
}

/** How many lines of each kind the log holds. */
export interface LogCounts {
  errors: number;
  warnings: number;
  lines: number;
}

export function logCounts(lines: readonly CaptureLog[]): LogCounts {
  return {
    errors: lines.filter((line) => line.level === "error").length,
    warnings: lines.filter((line) => line.level === "warn").length,
    lines: lines.length,
  };
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "1 error · 3 warnings · 214 lines" as its three parts. */
export function countLabels(counts: LogCounts): {
  errors: string;
  warnings: string;
  lines: string;
} {
  return {
    errors: plural(counts.errors, "error"),
    warnings: plural(counts.warnings, "warning"),
    lines: plural(counts.lines, "line"),
  };
}

/** What the page renders: the filtered lines (the newest {@link TAIL_LIMIT}) and what was cut. */
export interface VisibleLog {
  rows: LogViewRow[];
  /** Lines matching the filter. */
  matching: number;
  truncated: boolean;
}

export function visibleLog(
  attempt: CaptureAttempt,
  lines: readonly CaptureLog[],
  filter: LogFilter,
): VisibleLog {
  const matching = lines.filter((line) => matches(line, filter));
  const shown = matching.slice(-TAIL_LIMIT);
  return {
    rows: shown.map((line) => ({
      seq: line.seq,
      level: line.level,
      offset: offsetOf(attempt, line),
      time: line.createdAt,
      message: line.message,
      fields: fieldsText(line.fields),
    })),
    matching: matching.length,
    truncated: matching.length > shown.length,
  };
}

/** The whole log as plain text, one line per stored line, for `log.txt`. */
export function plainTextLog(attempt: CaptureAttempt, lines: readonly CaptureLog[]): string {
  return lines
    .map((line) => {
      const fields = fieldsText(line.fields);
      return `${String(line.seq).padStart(5)} ${offsetOf(attempt, line)} ${line.level.toUpperCase().padEnd(5)} ${line.message}${fields ? ` ${fields}` : ""}`;
    })
    .join("\n")
    .concat(lines.length > 0 ? "\n" : "");
}
