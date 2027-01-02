import type { Logger } from "pino";
import { parseDesignUrl, type DesignProvider } from "../adapters/design.ts";
import { DEFAULT_VIEWPORTS, isDisabledStory } from "../adapters/story-source.ts";
import type { DiscoverOptions } from "../adapters/story-source.ts";
import type { BuildModel } from "../models/build.ts";
import { emitAttemptLog } from "../models/capture-attempt.ts";
import { rethrowIfAbandoned } from "../models/job-hold.ts";
import { removeJobScratch } from "../publish/scratch.ts";
import { persistStorybookStatics } from "../publish/statics.ts";
import type { Build } from "../schema/build.ts";
import type { Project } from "../schema/project.ts";
import { withSpan } from "../tracing.ts";
import { storybookDir as storybookDirKey } from "../utils/paths.ts";
import { timed } from "../utils/timing.ts";
import { affectedPathsFor } from "./affected.ts";
import { assertSupportedBrowsers, resolveBrowsers } from "./browsers.ts";
import { logInvalidDesigns } from "./design.ts";
import { closeEarlierAttempts, dropEarlierResult } from "./earlier-run.ts";
import { assertModeCaps, enrichStories } from "./enrich.ts";
import { classifyFailures, type FailureSets } from "./failure-sets.ts";
import { prepareStorybook } from "./materialize.ts";
import { captureAcrossBrowsers, type MatrixInput } from "./matrix.ts";
import { parseModesAllowlist } from "./modes.ts";
import type { CaptureJobInput, CaptureJobOptions, CaptureSummary } from "./orchestrator.ts";
import { persistCapture } from "./pipeline.ts";
import { fanOutCapture } from "./shards/fan-out.ts";
import { resolveViewports } from "./sizing.ts";
import { detectUnstableRenders } from "./stability.ts";
import { storybookUrlSource } from "./storybook-urls.ts";
import { StorybookAdapter } from "./storybook.ts";
import { switchStoriesFor } from "./switch-stories.ts";
import { offeredTargets } from "./targets.ts";
import { runProjectTests } from "./tests.ts";
import { isRetried } from "./token-chunks.ts";

/** What every phase of one capture job reads. */
interface PhaseEnv {
  input: CaptureJobInput;
  options: CaptureJobOptions;
  builds: BuildModel;
  build: Build;
  project: Project;
  logger: Logger | undefined;
  startTime: number;
  /** Removes the job's scratch dir once, whichever of success, fan-out or failure comes first. */
  cleanScratch: () => Promise<void>;
}

/** What the extract phase worked out before anything renders. */
interface Prepared {
  storybookDir: string;
  discovered: Awaited<ReturnType<StorybookAdapter["discover"]>>;
  stories: MatrixInput["stories"];
  viewports: MatrixInput["viewports"];
  browsers: ReturnType<typeof resolveBrowsers>;
  storybookUrl: MatrixInput["storybookUrl"];
}

type TestRun = Awaited<ReturnType<typeof runProjectTests>>;
type Matrix = Awaited<ReturnType<typeof captureAcrossBrowsers>>;

/** Parser over the configured design providers, or undefined when there are none. */
function designParser(providers: DesignProvider[] | undefined): DiscoverOptions["parseDesignUrl"] {
  if (!providers || providers.length === 0) return undefined;
  return (raw) => parseDesignUrl(providers, raw)?.ref ?? null;
}

/**
 * Execute the phase pipeline inside the `capture.job` span: extract, render, persist, finalize.
 * A cancelled build is skipped untouched (`cancelled` is terminal).
 */
export async function runCapturePhases(
  input: CaptureJobInput,
  options: CaptureJobOptions,
  builds: BuildModel,
  build: Build,
  project: Project,
): Promise<CaptureSummary> {
  const logger = options.logger?.child({
    buildId: input.buildId,
    reqId: input.reqId,
    ...(input.attempt ? { attemptNo: input.attempt.attemptNo } : {}),
  });
  if (build.status === "cancelled") {
    logger?.info("build is cancelled; capture skipped");
    return { storyCount: 0, failedCount: 0 };
  }
  await enterCapturing(options, builds, build.id);
  const cleanScratch = scratchCleaner(options.scratchDir, project.id, build.id, logger);
  const env: PhaseEnv = {
    input,
    options,
    builds,
    build,
    project,
    logger,
    cleanScratch,
    startTime: performance.now(),
  };
  try {
    return await runPhases(env);
  } catch (error) {
    return await failCapture(env, error);
  }
}

/** Show the build as `capturing`; a run whose job went to a later attempt stops before it renders. */
async function enterCapturing(
  options: CaptureJobOptions,
  builds: BuildModel,
  buildId: string,
): Promise<void> {
  const { status } = await builds.setStatus(buildId, "capturing");
  if (status !== "capturing") await options.hold?.check();
}

/**
 * Statics are persisted to storage once extracted; the copy on disk is only scratch. Removed as
 * soon as rendering ends (before persist, so no I/O sits between the build's final status and the
 * status fan-out) or on any failure, whichever comes first.
 */
function scratchCleaner(
  scratchDir: string,
  projectId: string,
  buildId: string,
  logger: Logger | undefined,
): () => Promise<void> {
  let pending = true;
  return async () => {
    if (pending) {
      pending = false;
      await removeJobScratch(scratchDir, projectId, buildId, logger);
    }
  };
}

async function runPhases(env: PhaseEnv): Promise<CaptureSummary> {
  const prepared = await prepareRun(env, await extractStorybook(env));
  const testRun = await runTests(env, prepared);
  // A big build is planned into shards that other workers render; this job's part ends there.
  const fanned = await fanOut(env, prepared, testRun);
  if (fanned) {
    await env.cleanScratch();
    return fanned;
  }
  await closeEarlierAttempts(env, env.input.attempt?.id, "superseded by a new capture run");
  return await renderAndPersist(env, prepared, testRun);
}

async function renderAndPersist(
  env: PhaseEnv,
  prepared: Prepared,
  testRun: TestRun,
): Promise<CaptureSummary> {
  const matrixInput = matrixInputOf(env, prepared);
  const matrix = await renderStories(env, prepared, matrixInput);
  const failures = blockingFailures(prepared, matrix, testRun);
  const persistStart = performance.now();
  await persistResults(env, prepared, matrix, matrixInput, failures);
  await env.cleanScratch();
  await logDuration(env, "info", "capture persisted", performance.now() - persistStart);
  await logDuration(env, "info", "capture completed", performance.now() - env.startTime);
  return { storyCount: prepared.stories.length, failedCount: failures.blocking.size };
}

/** One `info`/`error` line to the logger and the attempt log, carrying a rounded duration. */
async function logDuration(
  env: PhaseEnv,
  level: "info" | "error",
  message: string,
  durationMs: number,
  error?: unknown,
): Promise<void> {
  const rounded = Math.round(durationMs);
  const fields =
    error === undefined ? { durationMs: rounded } : { durationMs: rounded, err: error };
  env.logger?.[level](fields, message);
  await emitAttemptLog(env.input.recordLog, env.logger, level, message, { durationMs: rounded });
}

async function extractStorybook(env: PhaseEnv): Promise<string> {
  const { options, project, build } = env;
  const extractStart = performance.now();
  const storybookDir = await timed(
    "capture.extract",
    async () =>
      await withSpan("capture.extract", async () => {
        return await prepareStorybook(options.storage, options.scratchDir, project.id, build.id, {
          limits: options.limits,
        });
      }),
  );
  await logDuration(env, "info", "storybook extracted", performance.now() - extractStart);
  // Persist the extracted statics to storage so the published Storybook
  // (`storybookDir`) can be served after the scratch dir is cleaned up.
  await persistStaticsOnce(env, storybookDir);
  return storybookDir;
}

/**
 * Persist the extracted statics unless publishing already did: a build with a
 * `storybook/manifest.json` has its files in the content store, so writing them again is waste.
 */
async function persistStaticsOnce(env: PhaseEnv, storybookDir: string): Promise<void> {
  const { options, project, build, logger } = env;
  if (await staticsAlreadyPersisted(env)) return;
  const staticsStart = performance.now();
  await timed("capture.persist-statics", async () => {
    await withSpan("capture.persist-statics", async () => {
      await persistStorybookStatics(
        options.storage,
        storybookDir,
        project.id,
        build.id,
        options.db,
      );
    });
  });
  const durationMs = Math.round(performance.now() - staticsStart);
  logger?.info({ durationMs }, "storybook statics persisted");
  await emitAttemptLog(env.input.recordLog, logger, "info", "storybook statics persisted", {
    durationMs,
  });
}

async function staticsAlreadyPersisted(env: PhaseEnv): Promise<boolean> {
  const { options, project, build, logger } = env;
  if (!(await options.storage.exists(`${storybookDirKey(project.id, build.id)}/manifest.json`))) {
    return false;
  }
  logger?.info("storybook statics already persisted; skipped");
  await emitAttemptLog(env.input.recordLog, logger, "info", "storybook statics already persisted");
  return true;
}

/** Discover the stories and settle viewports, engines and the Storybook URL they render from. */
async function prepareRun(env: PhaseEnv, storybookDir: string): Promise<Prepared> {
  const { options, project, build, logger } = env;
  const discovered = await new StorybookAdapter().discover(storybookDir, {
    parseDesignUrl: designParser(options.design),
  });
  logInvalidDesigns(logger, discovered);
  const { viewports, browsers } = await runTargets(env);
  const storybookUrl = storybookUrlSource(options, { build, project });
  const enriched = await enrichStories({
    runner: options.runner,
    buildId: build.id,
    storybookDir,
    stories: discovered.filter((s) => !isDisabledStory(s)),
    target: browsers[0] ?? "chromium",
    allowlist: parseModesAllowlist(project.modesAllowlist),
    logger,
    storybookUrl,
  });
  const stories = enriched.filter((s) => !isDisabledStory(s));
  assertModeCaps(stories, viewports);
  return { storybookDir, discovered, stories, viewports, browsers, storybookUrl };
}

/** Viewports (project JSON → server override → default) and the engines the runner offers. */
async function runTargets(env: PhaseEnv): Promise<Pick<Prepared, "viewports" | "browsers">> {
  const { options, project } = env;
  const rawViewports = (project as unknown as { viewports?: string | null }).viewports;
  const viewports = resolveViewports(rawViewports, DEFAULT_VIEWPORTS, options.viewports);
  const browsers = resolveBrowsers(project);
  assertSupportedBrowsers(
    browsers,
    offeredTargets(options.runner, {
      publicOrigin: await options.publicOrigin?.(),
      hasSecret: options.secret !== undefined,
    }),
  );
  return { viewports, browsers };
}

/** Opt-in `.test()` runs: a failing test fails the build like a failing play function. */
async function runTests(env: PhaseEnv, prepared: Prepared): Promise<TestRun> {
  const { options, builds, build, project, logger } = env;
  return await runProjectTests({
    runner: options.runner,
    builds,
    build,
    project,
    storybookDir: prepared.storybookDir,
    stories: prepared.discovered,
    target: prepared.browsers[0] ?? "chromium",
    storybookUrl: prepared.storybookUrl,
    logger,
    recordLog: env.input.recordLog,
  });
}

async function fanOut(
  env: PhaseEnv,
  prepared: Prepared,
  testRun: TestRun,
): Promise<CaptureSummary | null> {
  return await fanOutCapture({
    options: env.options,
    input: env.input,
    build: env.build,
    project: env.project,
    stories: prepared.stories,
    viewports: prepared.viewports,
    browsers: prepared.browsers,
    logger: env.logger,
    testFailed: testRun.blocking,
  });
}

function matrixInputOf(env: PhaseEnv, prepared: Prepared): MatrixInput {
  const { options, input, build } = env;
  return {
    db: options.db,
    hold: options.hold,
    storage: options.storage,
    tables: options.tables,
    runner: options.runner,
    recordLog: input.recordLog,
    progress: input.progress,
    build,
    project: env.project,
    stories: prepared.stories,
    viewports: prepared.viewports,
    storybookDir: prepared.storybookDir,
    browsers: prepared.browsers,
    affectedPaths: affectedPathsFor(build),
    renderTimeoutMs: options.renderTimeoutMs,
    storybookUrl: prepared.storybookUrl,
    logger: env.logger,
    switchStories: switchStoriesFor(env.project, {
      vetoed: options.switchStoriesVetoed === true,
      runner: options.runner,
      log: (message, fields) => {
        env.logger?.info(fields, message);
      },
    }),
  };
}

async function renderStories(
  env: PhaseEnv,
  prepared: Prepared,
  matrixInput: MatrixInput,
): Promise<Matrix> {
  const { logger } = env;
  const renderStart = performance.now();
  const matrix = await timed(
    "capture.render",
    async () =>
      await withSpan("capture.render", async () => await captureAcrossBrowsers(matrixInput), {
        "storyshelf.browsers": prepared.browsers.join(","),
      }),
  );
  const durationMs = Math.round(performance.now() - renderStart);
  logger?.info(
    { durationMs, storyCount: prepared.stories.length, browsers: prepared.browsers },
    "stories rendered",
  );
  await emitAttemptLog(env.input.recordLog, logger, "info", "stories rendered", {
    durationMs,
    storyCount: prepared.stories.length,
    rendered: matrix.renderCount,
  });
  return matrix;
}

function blockingFailures(prepared: Prepared, matrix: Matrix, testRun: TestRun): FailureSets {
  const classified = classifyFailures(prepared.stories, matrix.failures);
  for (const id of testRun.blocking) classified.blocking.add(id);
  return classified;
}

async function persistResults(
  env: PhaseEnv,
  prepared: Prepared,
  matrix: Matrix,
  matrixInput: MatrixInput,
  failures: FailureSets,
): Promise<void> {
  const { options, build, project } = env;
  // Only now: a run that fails before it has anything to store leaves the earlier result readable.
  await dropEarlierResult(env);
  await timed("capture.persist", async () => {
    await withSpan("capture.persist", async () => {
      await persistCapture(
        {
          db: options.db,
          tables: options.tables,
          storage: options.storage,
          images: options.runner.images,
          hold: options.hold,
          project,
          build,
          viewports: prepared.viewports,
          captures: matrix.captures,
          inherited: matrix.inherited,
          browsers: prepared.browsers,
          logger: env.logger,
          recordLog: env.input.recordLog,
          progress: env.input.progress,
          secret: options.secret,
        },
        failures.blocking,
        failures.flaky,
        failures.a11y,
        async () => {
          await detectUnstableRenders(matrixInput);
        },
      );
    });
  });
}

/**
 * Record a failed capture and rethrow. A run the queue will retry logs its error and leaves the
 * build as it is: `failed` is an end state, which the retry could not leave. An abandoned run
 * (deadline, or a job another attempt holds) writes nothing: a redelivery may own the scratch and
 * the build.
 */
async function failCapture(env: PhaseEnv, error: unknown): Promise<never> {
  await rethrowIfAbandoned(error, env.options.hold);
  await env.cleanScratch();
  await logDuration(env, "error", "capture failed", performance.now() - env.startTime, error);
  if (isRetried(error, env.input.final)) throw error;
  await env.builds.setStatus(env.build.id, "failed").catch((markError: unknown) => {
    env.logger?.error({ err: markError }, "failed to mark build failed after capture error");
  });
  throw error;
}
