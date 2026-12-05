/**
 * Evidence for ADR 0052's gate (#1605): when two captures that must be byte-identical differ, keep
 * both PNGs and what is known about each, so a failure in CI can be read instead of re-run. Test
 * support only: no build entry imports it.
 */

import type { RenderedSnapshot } from "@storyshelf/core/adapter/capture-runner";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

/** One side of a comparison: the capture, and the log lines the runner wrote about its story. */
export interface GateCapture {
  capture: RenderedSnapshot;
  logs: unknown[];
}

/**
 * Write a mismatch to `dir`: `<stem>.expected.png` and `<stem>.actual.png` for whichever side has a
 * capture, and `<stem>.json` with each side's metadata (null for a missing side). Resolves to the
 * paths written.
 */
export async function writeMismatch(
  dir: string,
  label: string,
  key: string,
  expected: GateCapture | undefined,
  actual: GateCapture | undefined,
): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const stem = join(dir, evidenceStem(label, key));
  const files: [string, Buffer | string][] = [];
  if (expected) files.push([`${stem}.expected.png`, expected.capture.screenshot]);
  if (actual) files.push([`${stem}.actual.png`, actual.capture.screenshot]);
  const meta = {
    label,
    key,
    expected: expected ? describe(expected) : null,
    actual: actual ? describe(actual) : null,
  };
  files.push([`${stem}.json`, `${JSON.stringify(meta, null, 2)}\n`]);
  await Promise.all(
    files.map(async ([path, data]) => {
      await writeFile(path, data);
    }),
  );
  return files.map(([path]) => path);
}

/** Where evidence goes: `SHELF_GATE_ARTIFACTS_DIR`, else the repository's `.tmp/gate-evidence`. */
export function evidenceDir(env: Record<string, string | undefined> = process.env): string {
  const named = env["SHELF_GATE_ARTIFACTS_DIR"];
  if (named) return resolve(named);
  return resolve(import.meta.dirname, "..", "..", "..", ".tmp", "gate-evidence");
}

/**
 * One gate execution's own folder under `base`, so repeated or concurrent runs never overwrite or
 * mix each other's files: `gate-<ISO time>-<pid>-<random>`. The random part covers two processes
 * in different PID namespaces that share a PID and a millisecond. Created only when a mismatch is
 * written, so a passing run leaves nothing behind.
 */
export function executionDir(
  base: string,
  now = new Date(),
  pid = process.pid,
  token = randomUUID().slice(0, 8),
): string {
  return join(base, `gate-${now.toISOString().replaceAll(":", "-")}-${String(pid)}-${token}`);
}

/** A file-name-safe stem for one comparison, e.g. `run-1--components-button--flaky-tag_narrow`. */
export function evidenceStem(label: string, key: string): string {
  return `${fileSafe(label)}--${fileSafe(key)}`;
}

function fileSafe(text: string): string {
  return text.replaceAll(/[^\w.-]+/gu, "_").replaceAll(/^_+|_+$/gu, "");
}

/**
 * The calls of a mock logger (`[fields, message]`) whose fields name `storyId`: the settle
 * warnings (phase, wait, problem) and session ends the runner logged for that story.
 */
export function logLinesFor(calls: readonly unknown[][], storyId: string): unknown[] {
  return calls.filter((call) => {
    const fields = call[0];
    return typeof fields === "object" && fields !== null && "storyId" in fields
      ? fields.storyId === storyId
      : false;
  });
}

function describe({ capture, logs }: GateCapture): Record<string, unknown> {
  return {
    storyId: capture.story.id,
    viewportName: capture.viewportName,
    viewport: capture.viewport ?? null,
    switched: capture.switched === true,
    bytes: capture.screenshot.length,
    durationMs: capture.durationMs ?? null,
    logs,
  };
}
