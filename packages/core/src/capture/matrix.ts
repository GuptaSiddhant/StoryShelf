/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
import type { Logger } from "pino";
import type {
  CaptureRunner,
  CaptureTarget,
  RenderFailure,
  RenderedSnapshot,
  SwitchStoriesRequest,
} from "../adapters/capture-runner.ts";
import { TargetLaunchError } from "../adapters/capture-target.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { StorageAdapter } from "../adapters/storage.ts";
import { isFlakyStory, type StoryEntry, type Viewport } from "../adapters/story-source.ts";
/** The browser loop: one partition + render pass per engine, sequentially. */
import type { BaselineMap } from "../models/baseline-map.ts";
import { BaselineModel } from "../models/baseline.ts";
import type { AttemptLogRecorder } from "../models/capture-attempt.ts";
import type { JobHold } from "../models/job-hold.ts";
import type { Build } from "../schema/build.ts";
import type { CaptureLogLevel } from "../schema/capture-attempt.ts";
import type { Project } from "../schema/project.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { storeScreenshot } from "../utils/screenshot-store.ts";
import { partitionAffectedStories, type InheritedStory } from "./affected.ts";
import { mirrorAttemptLog, type AttemptMirror } from "./attempt-logger.ts";
import { primaryTargetOf, resolveBrowsers } from "./browsers.ts";
import { assertScreenshotBuffer } from "./guards.ts";
import {
  renderIsolating,
  type IsolatedResult,
  type IsolationNote,
  type IsolationOptions,
  type PassOutcome,
} from "./isolate.ts";
import type { PipelineTables } from "./pipeline.ts";
import type { CaptureProgress } from "./progress.ts";
import type { RenderRequest } from "./render.ts";
import type { EngineWork } from "./shard-plan.ts";
import type { StorybookUrlSource } from "./storybook-urls.ts";
import { resolveStoryViewports } from "./storybook.ts";
import { replaceStories, switchRequestOf, unconfirmedStories } from "./switch-confirm.ts";
import { renderInSlices, SignedUrlLifetimeError } from "./token-chunks.ts";

/** Inputs shared by every engine's pass. */
export interface MatrixInput {
  db: DatabaseAdapter;
  /** The running job's hold: what the run writes applies only while it lasts (#1192). */
  hold?: JobHold | undefined;
  storage: StorageAdapter;
  tables: PipelineTables;
  runner: CaptureRunner;
  build: Build;
  project: Project;
  stories: StoryEntry[];
  viewports: Viewport[];
  storybookDir: string;
  browsers: readonly CaptureTarget[];
  affectedPaths: string[] | null;
  /** Explicit render budget; unset scales with the number of captures. */
  renderTimeoutMs?: number | undefined;
  logger: Logger | undefined;
  /** Records the pass on the build attempt (partitioning, progress, failures). */
  recordLog?: AttemptLogRecorder | undefined;
  /** Called on every screenshot taken, so a long healthy render keeps its job's lease. */
  progress?: CaptureProgress | undefined;
  /**
   * Handle for this job's render calls, so cancelling it reaches only them: the shard id when
   * rendering a shard (sibling shards of one build render at once), the build id otherwise.
   */
  runId?: string | undefined;
  /** The shard's 1-based position in the plan, passed to the runner; absent outside a shard. */
  shardIndex?: number | undefined;
  /** Mints the signed URL for a `reach: "url"` target at the start of each pass. */
  storybookUrl?: StorybookUrlSource | undefined;
  /**
   * Let the runner switch stories inside loaded pages for the stories that have a baseline
   * (ADR 0052), decided once per build by `switchStoriesFor`. Off for every second render.
   */
  switchStories?: boolean | undefined;
}

/** Everything the passes produced, every row tagged with its engine. */
export interface MatrixResult {
  captures: RenderedSnapshot[];
  failures: RenderFailure[];
  inherited: InheritedStory[];
  /** Stories rendered, summed over engines. */
  renderCount: number;
}

/**
 * Capture every story on every engine, one engine at a time (browsers are
 * heavy; parallel launches would multiply memory). Each engine resolves its
 * own baselines, so affected capture inherits per engine.
 */
export async function captureAcrossBrowsers(input: MatrixInput): Promise<MatrixResult> {
  const result: MatrixResult = { captures: [], failures: [], inherited: [], renderCount: 0 };
  for (const browser of input.browsers) {
    // oxlint-disable-next-line no-await-in-loop -- engines run sequentially by design
    const pass = await captureOnBrowser(input, browser);
    result.captures.push(...pass.captures);
    result.failures.push(...pass.failures);
    result.inherited.push(...pass.inherited);
    result.renderCount += pass.renderCount;
  }
  return result;
}

/** Which stories each engine renders and which inherit their baseline, decided before any render. */
export interface PartitionedWork {
  work: EngineWork[];
  inherited: InheritedStory[];
}

/**
 * Affected-capture partitioning for every engine, without rendering: the plan stage of a sharded
 * capture decides what to render (and how to slice it) before any browser starts.
 */
export async function partitionBrowsers(input: MatrixInput): Promise<PartitionedWork> {
  const { project, build } = input;
  const work: EngineWork[] = [];
  const inherited: InheritedStory[] = [];
  for (const browser of input.browsers) {
    // oxlint-disable-next-line no-await-in-loop -- one engine at a time, like the render loop
    const partition = await partitionAffectedStories({
      db: input.db,
      tables: input.tables,
      projectId: project.id,
      branch: build.gitBranch,
      defaultBranch: project.gitDefaultBranch,
      stories: input.stories,
      viewports: input.viewports,
      browser,
      affectedPaths: input.affectedPaths,
      baselineSha: build.baselineSha,
    });
    work.push({ browser, stories: partition.render });
    inherited.push(...tagged(partition.inherited, browser));
  }
  return { work, inherited };
}

/**
 * Render explicit per-engine work (one shard's slice), engine by engine. Nothing is inherited here.
 *
 * A story that crashes the browser is narrowed down and failed on its own, so it does not take the
 * rest of the slice with it — see {@link renderIsolating}.
 */
export async function renderWork(
  input: MatrixInput,
  work: readonly EngineWork[],
): Promise<MatrixResult> {
  const result: MatrixResult = { captures: [], failures: [], inherited: [], renderCount: 0 };
  for (const engine of work) {
    // oxlint-disable-next-line no-await-in-loop -- engines run sequentially by design
    const pass = await withMirror(
      input,
      async (mirror) => await isolatedPass(input, engine.browser, mirror, engine.stories, []),
    );
    result.captures.push(...pass.captures);
    result.failures.push(...pass.failures);
    result.renderCount += pass.renderCount;
  }
  return result;
}

/**
 * One engine's render, with a crashing story narrowed down and failed on its own rather than taking
 * the rest of the pass with it — see {@link renderIsolating}.
 */
async function isolatedPass(
  input: MatrixInput,
  browser: CaptureTarget,
  mirror: AttemptMirror,
  toRender: StoryEntry[],
  inherited: InheritedStory[],
): Promise<MatrixResult> {
  const options: IsolationOptions = {
    note: isolationNote(mirror, browser),
    viewportsOf: (story) =>
      resolveStoryViewports(story, input.viewports).map((viewport) => viewport.name),
  };
  const baselines = input.switchStories ? await baselinesOf(input, browser) : undefined;
  // Only the first render may switch: narrowing a crash, and every second render, use fresh pages.
  let request = baselines && switchRequestOf(toRender, input.viewports, baselines, browser);
  // A first build has nothing to confirm against, so nothing may be switched.
  if (request?.baselined.length === 0) request = undefined;
  const first = await renderIsolating(
    toRender,
    async (slice) => {
      const once = request;
      request = undefined;
      return await attemptPass(input, browser, mirror, slice, once);
    },
    options,
  );
  const pass = baselines
    ? await confirmSwitched(input, browser, mirror, { first, baselines, toRender, options })
    : first;
  return {
    captures: fillEnvironment(pass.captures),
    failures: pass.failures,
    inherited,
    renderCount: pass.renderCount,
  };
}

/** The baselines this engine's captures compare against, as the persist step resolves them. */
async function baselinesOf(input: MatrixInput, browser: CaptureTarget): Promise<BaselineMap> {
  return await new BaselineModel(input.db, input.tables).loadFor(
    input.project.id,
    input.build.gitBranch,
    input.project.gitDefaultBranch,
    [browser],
  );
}

/**
 * Decision 5 of ADR 0052: keep a switched capture only when it is identical to its baseline;
 * render every other switched story again on fresh pages and take that render instead.
 */
async function confirmSwitched(
  input: MatrixInput,
  browser: CaptureTarget,
  mirror: AttemptMirror,
  pass: {
    first: IsolatedResult;
    baselines: BaselineMap;
    toRender: StoryEntry[];
    options: IsolationOptions;
  },
): Promise<IsolatedResult> {
  const { first } = pass;
  const switched = first.captures.filter((capture) => capture.switched === true).length;
  if (switched === 0) return first;
  const again = unconfirmedStories(first.captures, pass.baselines, browser);
  mirror.log("info", "story switching: switched captures confirmed against their baselines", {
    browser,
    switched,
    renderedAgain: again.size,
  });
  if (again.size === 0) return first;
  const fresh = await renderIsolating(
    pass.toRender.filter((story) => again.has(story.id)),
    async (slice) => await attemptPass(input, browser, mirror, slice),
    pass.options,
  );
  return {
    captures: replaceStories(first.captures, fresh.captures, again),
    failures: replaceStories(first.failures, fresh.failures, again),
    renderCount: first.renderCount,
    poisoned: [...first.poisoned, ...fresh.poisoned],
  };
}

/** One render pass that never throws: a crash comes back beside whatever it captured first. */
async function attemptPass(
  input: MatrixInput,
  browser: CaptureTarget,
  mirror: AttemptMirror,
  stories: StoryEntry[],
  switchStories?: SwitchStoriesRequest,
): Promise<PassOutcome> {
  const spooled: RenderedSnapshot[] = [];
  try {
    const pass = await renderPass(input, browser, mirror, stories, spooled, switchStories);
    return { captures: pass.captures, failures: pass.failures };
  } catch (error) {
    // The browser never started, the signed URL lifetime cannot fit the pass, or the job was
    // cancelled (or lost its lease): no story is at fault, so it is not isolated or retried.
    if (
      error instanceof TargetLaunchError ||
      error instanceof SignedUrlLifetimeError ||
      error instanceof JobAbortedError
    ) {
      throw error;
    }
    // A pass the job's cancel (or lost lease) ended crashed because of it: stop, never isolate.
    input.progress?.();
    mirror.log("warn", "render pass crashed, isolating the story at fault", {
      browser,
      stories: stories.length,
      captured: spooled.length,
      err: error instanceof Error ? error.message : String(error),
    });
    return { captures: spooled, failures: [], error };
  }
}

/** Record how a crash was narrowed down on the attempt log. */
function isolationNote(mirror: AttemptMirror, browser: CaptureTarget): IsolationNote {
  return (event, fields) => {
    if (event === "poisoned") {
      mirror.log("error", "story crashed the browser on its own", { browser, ...fields });
      return;
    }
    const message =
      event === "isolating"
        ? "retrying the stories a crash interrupted"
        : "giving up on the stories left after repeated crashes";
    mirror.log("warn", message, { browser, ...fields });
  };
}

/**
 * Give captures spooled before a crash the environment a later pass reported: every pass of an
 * engine runs on the same browser build and host, so the one fingerprint covers them all.
 */
function fillEnvironment(captures: RenderedSnapshot[]): RenderedSnapshot[] {
  const known = captures.find((capture) => capture.environment)?.environment;
  if (!known) {
    return captures;
  }
  for (const capture of captures) {
    capture.environment ??= known;
  }
  return captures;
}

async function captureOnBrowser(input: MatrixInput, browser: CaptureTarget): Promise<MatrixResult> {
  return await withMirror(input, async (mirror) => await passOnBrowser(input, browser, mirror));
}

/**
 * Run `pass` with a mirror of the attempt log, and flush it however the pass ends. A flush throws
 * only when the run was abandoned, and that is then how the run ends, so that it records nothing;
 * any other error of the pass is logged first.
 */
async function withMirror<T>(
  input: MatrixInput,
  pass: (mirror: AttemptMirror) => Promise<T>,
): Promise<T> {
  const mirror = mirrorAttemptLog(input.logger, input.recordLog, flakyDowngrade(input.stories));
  let result: T;
  try {
    result = await pass(mirror);
  } catch (error) {
    await mirror.flush().catch((abandoned: unknown) => {
      if (!(error instanceof JobAbortedError)) {
        input.logger?.warn({ err: error, buildId: input.build.id }, "abandoned render pass failed");
      }
      throw abandoned;
    });
    throw error;
  }
  await mirror.flush();
  return result;
}

/**
 * Failures of flaky stories are non-blocking, so the attempt log shows them as
 * warnings (matching "flaky story failed (non-blocking)"), not errors.
 */
function flakyDowngrade(
  stories: StoryEntry[],
): (level: CaptureLogLevel, fields?: Record<string, unknown>) => CaptureLogLevel {
  const flaky = new Set(stories.filter((story) => isFlakyStory(story)).map((story) => story.id));
  return (level, fields) =>
    level === "error" && typeof fields?.["storyId"] === "string" && flaky.has(fields["storyId"])
      ? "warn"
      : level;
}

async function passOnBrowser(
  input: MatrixInput,
  browser: CaptureTarget,
  mirror: AttemptMirror,
): Promise<MatrixResult> {
  const { project, build } = input;
  const partition = await partitionAffectedStories({
    db: input.db,
    tables: input.tables,
    projectId: project.id,
    branch: build.gitBranch,
    defaultBranch: project.gitDefaultBranch,
    stories: input.stories,
    viewports: input.viewports,
    browser,
    affectedPaths: input.affectedPaths,
    baselineSha: build.baselineSha,
  });
  mirror.log("info", "affected capture partitioned", {
    browser,
    rendered: partition.render.length,
    inherited: partition.inherited.length,
    total: input.stories.length,
  });
  const inherited = tagged(partition.inherited, browser);
  if (partition.render.length === 0) {
    return { captures: [], failures: [], inherited, renderCount: 0 };
  }
  return await isolatedPass(input, browser, mirror, partition.render, inherited);
}

/**
 * One engine's render call. `spooled` may be supplied by the caller so that the screenshots taken
 * before a crash survive the throw (they stream in through `onCapture`).
 */
async function renderPass(
  input: MatrixInput,
  browser: CaptureTarget,
  mirror: AttemptMirror,
  toRender: StoryEntry[],
  spooled: RenderedSnapshot[],
  switchStories: SwitchStoriesRequest | undefined,
): Promise<MatrixResult> {
  const expected = toRender.flatMap((story) =>
    resolveStoryViewports(story, input.viewports),
  ).length;
  const rendered = await renderInSlices({
    runner: input.runner,
    request: {
      ...renderRequest(input, browser, toRender, spooled, { mirror, expected }),
      ...(switchStories ? { switchStories } : {}),
    },
    browser,
    storybookUrl: input.storybookUrl,
    captureCount: (story) => resolveStoryViewports(story, input.viewports).length,
    renderTimeoutMs: input.renderTimeoutMs,
    checkpoint: input.progress,
  });
  mirror.log("info", "render pass finished", {
    browser,
    captured: spooled.length + rendered.captures.length,
    failed: rendered.failures.length,
    expected,
    imageEngine: input.runner.images.state().engine,
  });
  const { environment } = rendered;
  return {
    captures: withEnvironment([...spooled, ...tagged(rendered.captures, browser)], environment),
    failures: tagged(rendered.failures, browser),
    inherited: [],
    renderCount: toRender.length,
  };
}

/** The render call for one engine; captures stream into `spooled` as they are taken. */
function renderRequest(
  input: MatrixInput,
  browser: CaptureTarget,
  stories: StoryEntry[],
  spooled: RenderedSnapshot[],
  progress: { mirror: AttemptMirror; expected: number },
): RenderRequest {
  const { project, build } = input;
  return {
    onCapture: async (capture) => {
      spooled.push(await spoolCapture(input, browser, capture));
      input.progress?.();
      logProgress(progress, browser, spooled.length);
    },
    buildId: build.id,
    runId: input.runId ?? build.id,
    ...(input.shardIndex === undefined ? {} : { shardIndex: input.shardIndex }),
    storybookDir: input.storybookDir,
    stories,
    viewports: input.viewports,
    logger: progress.mirror.logger,
    executePlay: project.executePlay,
    playTimeoutMs: project.playTimeoutMs,
    runA11y: (project.runA11y ?? true) && browser === primaryTargetOf(resolveBrowsers(project)),
    target: browser,
  };
}

/** Screenshots between progress lines on the attempt log. */
const PROGRESS_EVERY = 10;

/** Record "captured N/M" every few screenshots so a long render keeps showing movement. */
function logProgress(
  progress: { mirror: AttemptMirror; expected: number },
  browser: CaptureTarget,
  captured: number,
): void {
  if (captured % PROGRESS_EVERY !== 0) return;
  progress.mirror.log("info", `captured ${captured}/${progress.expected} screenshots`, {
    browser,
    captured,
    expected: progress.expected,
  });
}

/**
 * Write a screenshot to storage the moment it is captured and keep only its
 * metadata, so memory holds the pages in flight rather than the whole build.
 */
async function spoolCapture(
  input: MatrixInput,
  browser: CaptureTarget,
  capture: RenderedSnapshot,
): Promise<RenderedSnapshot> {
  assertScreenshotBuffer(capture.screenshot);
  const storedPath = await storeScreenshot(input.storage, input.project.id, capture.screenshot);
  return { ...capture, browser, screenshot: EMPTY_SCREENSHOT, stored: true, storedPath };
}

const EMPTY_SCREENSHOT = Buffer.alloc(0);

/** Attach the render pass's environment to captures that carry none (a slice may have set its own). */
function withEnvironment(
  captures: RenderedSnapshot[],
  environment: RenderedSnapshot["environment"],
): RenderedSnapshot[] {
  if (environment) {
    for (const capture of captures) {
      capture.environment ??= environment;
    }
  }
  return captures;
}

/** Copy each row with its engine (runners may reuse result objects across calls). */
function tagged<T extends { browser?: string | undefined }>(
  rows: T[],
  browser: CaptureTarget,
): T[] {
  return rows.map((row) => Object.assign({}, row, { browser }));
}
