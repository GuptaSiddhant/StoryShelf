import type { RenderedSnapshot, StoryEntry } from "@storyshelf/core/adapter/capture-runner";
import { StorybookAdapter } from "@storyshelf/core/adapter/capture-runner";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createCaptureRunner } from "./capture-runner.ts";
import {
  evidenceDir,
  executionDir,
  logLinesFor,
  writeMismatch,
  type GateCapture,
} from "./gate-evidence.ts";
import { ensureFixtureBuilt } from "./integration-harness.ts";

/**
 * ADR 0052's correctness gate (decision 9) on whichever fixture `FIXTURE_DIR` names: every
 * snapshot taken with story switching on is byte-identical to the one taken with it off, over
 * three runs, one in reverse story order and one with a different page count, the deliberately
 * leaking stories included. Decision 5's second pass is not involved: the runner is called
 * directly, so a leak would show as a difference here instead of being repaired.
 *
 * Every difference, here and in the fresh/fresh check, leaves both PNGs and each capture's
 * metadata in `SHELF_GATE_ARTIFACTS_DIR` (default `.tmp/gate-evidence`); CI uploads it (#1605).
 */
const viewports = [
  { name: "desktop", width: 800, height: 600 },
  { name: "narrow", width: 420, height: 700 },
];

const logger = () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  child() {
    return this;
  },
});

type Shots = Map<string, GateCapture>;

const keyOf = (capture: RenderedSnapshot): string =>
  JSON.stringify([capture.story.id, capture.viewportName]);

let staticDir = "";
let stories: StoryEntry[] = [];
let fresh: Shots = new Map();
/** This execution's own evidence folder, so repeated runs never overwrite each other. */
const evidence = executionDir(evidenceDir());

async function render(options: {
  switching: boolean;
  concurrency: number;
  order?: StoryEntry[];
}): Promise<{ shots: Shots; switched: number; ms: number }> {
  const runner = createCaptureRunner({ concurrency: options.concurrency });
  const log = logger();
  const list = options.order ?? stories;
  const started = performance.now();
  const result = await runner.render({
    buildId: `switch-${String(options.switching)}`,
    storybookDir: staticDir,
    stories: list,
    viewports,
    logger: log as never,
    runA11y: false,
    ...(options.switching
      ? {
          switchStories: {
            baselined: list.flatMap((story) =>
              viewports.map((viewport) => ({ storyId: story.id, viewportName: viewport.name })),
            ),
          },
        }
      : {}),
  });
  const ms = Math.round(performance.now() - started);
  const summary = log.info.mock.calls.find((call) =>
    String(call[1]).startsWith("story switching:"),
  );
  if (summary) process.stdout.write(`  ${JSON.stringify(summary[0])}\n`);
  return {
    shots: new Map(
      result.captures.map((capture) => [keyOf(capture), { capture, logs: linesOf(log, capture) }]),
    ),
    switched: result.captures.filter((capture) => capture.switched).length,
    ms,
  };
}

/** What the runner logged about a capture's story (settle warnings, session ends). */
function linesOf(log: ReturnType<typeof logger>, capture: RenderedSnapshot): unknown[] {
  const calls = [log.warn, log.info, log.error].flatMap((fn) => fn.mock.calls as unknown[][]);
  return logLinesFor(calls, capture.story.id);
}

/**
 * The keys whose capture in `shots` is missing or differs from the one in `base`, checked over
 * `keys`; each one leaves its evidence under `label`.
 */
async function mismatches(
  label: string,
  base: Shots,
  shots: Shots,
  keys: Iterable<string> = base.keys(),
): Promise<string[]> {
  const out: string[] = [];
  for (const key of keys) {
    const expected = base.get(key);
    const got = shots.get(key);
    if (expected && got?.capture.screenshot.equals(expected.capture.screenshot)) continue;
    out.push(key);
    // oxlint-disable-next-line eslint/no-await-in-loop -- a handful of files, only on a failure
    await dump(label, key, expected, got);
  }
  return out;
}

async function dump(label: string, key: string, expected?: GateCapture, got?: GateCapture) {
  const written = await writeMismatch(evidence, label, key, expected, got);
  process.stdout.write(`  mismatch ${key}: evidence in ${written.join(", ")}\n`);
}

async function differences(label: string, shots: Shots): Promise<string[]> {
  return await mismatches(label, fresh, shots);
}

describe.skipIf(process.env["RUN_INTEGRATION"] !== "1")("story switching gate (ADR 0052)", () => {
  beforeAll(async () => {
    staticDir = await ensureFixtureBuilt();
    stories = (await new StorybookAdapter().discover(staticDir)).filter(
      (story) => story.type === "story" && story.parentId === undefined,
    );
    const first = await render({ switching: false, concurrency: 2 });
    const second = await render({ switching: false, concurrency: 2 });
    fresh = first.shots;
    // The gate means nothing if a fresh page is not reproducible on its own.
    expect(await mismatches("fresh-vs-fresh", fresh, second.shots, second.shots.keys())).toEqual(
      [],
    );
    process.stdout.write(`fresh pages: ${String(first.ms)} ms, ${String(fresh.size)} snapshots\n`);
  }, 600_000);

  it("includes the deliberately leaking stories", () => {
    expect(stories.filter((story) => story.title === "Leaks").length).toBeGreaterThanOrEqual(8);
  });

  it.each([1, 2, 3])(
    "run %i: every switched snapshot is byte-identical",
    async (run) => {
      const result = await render({ switching: true, concurrency: 2 });
      process.stdout.write(
        `switched run ${String(run)}: ${String(result.ms)} ms, ${String(result.switched)} switched\n`,
      );
      expect(await differences(`run-${String(run)}`, result.shots)).toEqual([]);
      expect(result.switched).toBeGreaterThan(0);
    },
    600_000,
  );

  it("reverse story order: byte-identical", async () => {
    const result = await render({
      switching: true,
      concurrency: 2,
      order: stories.toReversed(),
    });
    process.stdout.write(
      `reverse order: ${String(result.ms)} ms, ${String(result.switched)} switched\n`,
    );
    expect(await differences("reverse-order", result.shots)).toEqual([]);
  }, 600_000);

  it("a different page count: byte-identical", async () => {
    const result = await render({ switching: true, concurrency: 3 });
    process.stdout.write(
      `three pages: ${String(result.ms)} ms, ${String(result.switched)} switched\n`,
    );
    expect(await differences("three-pages", result.shots)).toEqual([]);
  }, 600_000);

  it("one page: the longest sessions, byte-identical", async () => {
    const result = await render({ switching: true, concurrency: 1 });
    process.stdout.write(
      `one page: ${String(result.ms)} ms, ${String(result.switched)} switched\n`,
    );
    expect(await differences("one-page", result.shots)).toEqual([]);
  }, 600_000);
});
