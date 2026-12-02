import type { CaptureAttempt, CaptureLog } from "@storyshelf/core/schema";
import { describe, expect, it } from "vitest";
import {
  TAIL_LIMIT,
  attemptDurationText,
  countLabels,
  fieldsText,
  formatDuration,
  formatOffset,
  logCounts,
  parseLogFilter,
  plainTextLog,
  visibleLog,
} from "./build-attempt-model.ts";

const attempt = (patch: Partial<CaptureAttempt> = {}): CaptureAttempt =>
  ({
    status: "completed",
    queuedAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:01.000Z",
    finishedAt: "2026-01-01T00:02:15.000Z",
    ...patch,
  }) as CaptureAttempt;

const line = (seq: number, level: string, fields: string | null = null): CaptureLog =>
  ({
    seq,
    level,
    message: `m${seq}`,
    fields,
    createdAt: new Date(Date.parse("2026-01-01T00:00:01.000Z") + seq * 1000).toISOString(),
  }) as CaptureLog;

describe("formatting", () => {
  it("formats durations and offsets", () => {
    expect(formatDuration(850)).toBe("850ms");
    expect(formatDuration(12_000)).toBe("12s");
    expect(formatDuration(134_000)).toBe("2m 14s");
    expect(formatOffset(72_345)).toBe("+01:12.345");
    expect(formatOffset(-5)).toBe("+00:00.000");
  });

  it("says running until an attempt has finished", () => {
    expect(attemptDurationText(attempt())).toBe("2m 14s");
    expect(attemptDurationText(attempt({ status: "running", finishedAt: null }))).toBe("running");
    expect(attemptDurationText(attempt({ status: "queued", startedAt: null }))).toBeNull();
  });

  it("renders fields as key=value, redacted, and keeps non-JSON text", () => {
    expect(fieldsText(null)).toBeNull();
    expect(fieldsText('{"a":1,"b":"x","c":{"d":true}}')).toBe('a=1 b=x c={"d":true}');
    expect(fieldsText("plain")).toBe("plain");
    expect(fieldsText('{"password":"correct horse","apiKey":{"a":1},"n":1}')).toBe(
      "password=[redacted] apiKey=[redacted] n=1",
    );
    expect(fieldsText('{"url":"https://x.test/?token=abc"}')).not.toContain("token=abc");
  });

  it("labels the counts", () => {
    expect(countLabels(logCounts([line(1, "error"), line(2, "warn"), line(3, "warn")]))).toEqual({
      errors: "1 error",
      warnings: "2 warnings",
      lines: "3 lines",
    });
  });
});

const lines = [line(1, "info"), line(2, "warn"), line(3, "error"), line(4, "debug")];
const seqs = (filter: Parameters<typeof visibleLog>[2]): number[] =>
  visibleLog(attempt(), lines, filter).rows.map((row) => row.seq);

describe("visibleLog", () => {
  it("parses the filter, defaulting to all", () => {
    expect(["warn", "error", "x", undefined].map((value) => parseLogFilter(value))).toEqual([
      "warn",
      "error",
      "all",
      "all",
    ]);
  });

  it("filters by level", () => {
    expect(seqs("all")).toEqual([1, 2, 3, 4]);
    expect(seqs("warn")).toEqual([2, 3]);
    expect(seqs("error")).toEqual([3]);
  });

  it("keeps the newest lines of a long log and says it cut", () => {
    const many = Array.from({ length: TAIL_LIMIT + 5 }, (_, i) => line(i + 1, "info"));
    const log = visibleLog(attempt(), many, "all");
    expect(log.rows).toHaveLength(TAIL_LIMIT);
    expect(log.rows[0]?.seq).toBe(6);
    expect(log).toMatchObject({ truncated: true, matching: TAIL_LIMIT + 5 });
    expect(visibleLog(attempt(), lines, "all").truncated).toBe(false);
  });
});

describe("plainTextLog", () => {
  it("is empty for no lines and one row per line otherwise", () => {
    expect(plainTextLog(attempt(), [])).toBe("");
    expect(plainTextLog(attempt(), [line(1, "info", '{"a":1}')])).toBe(
      "    1 +00:01.000 INFO  m1 a=1\n",
    );
  });
});
