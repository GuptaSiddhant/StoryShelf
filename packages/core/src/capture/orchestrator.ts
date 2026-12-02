import type { Logger } from "pino";
import type { CaptureRunner } from "../adapters/capture-runner.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { parseDesignUrl, type DesignProvider } from "../adapters/design.ts";
import type { NotifierProvider } from "../adapters/notifier/provider.ts";
import type { StorageAdapter } from "../adapters/storage.ts";
import { DEFAULT_VIEWPORTS, isDisabledStory } from "../adapters/story-source.ts";
import type { DiscoverOptions, Viewport } from "../adapters/story-source.ts";
import { BuildModel, type BuildTables } from "../models/build.ts";
import {
  emitAttemptLog,
  type AttemptLogRecorder,
  type CaptureAttemptTables,
} from "../models/capture-attempt.ts";
import type { CaptureLogTables } from "../models/capture-log.ts";
import type { GitConnectionModel } from "../models/git-connection.ts";
import type { ProjectTables } from "../models/project.ts";
import type { ExtractionLimits } from "../publish/limits.ts";
import { removeJobScratch } from "../publish/scratch.ts";
import { persistStorybookStatics } from "../publish/statics.ts";
import type { Build } from "../schema/build.ts";
import type { Project } from "../schema/project.ts";
import { parentContext, withSpan } from "../tracing.ts";
import type { SecretInput } from "../utils/encrypt.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { storybookDir as storybookDirKey } from "../utils/paths.ts";
import { roundedTimings, runWithTimings, timed } from "../utils/timing.ts";
import { affectedPathsFor } from "./affected.ts";
import { settleBranchStanding } from "./branch-standing.ts";
import { assertSupportedBrowsers, resolveBrowsers } from "./browsers.ts";
import { logInvalidDesigns } from "./design.ts";
import { assertModeCaps, enrichStories } from "./enrich.ts";
import { classifyFailures } from "./failure-sets.ts";
import { prepareStorybook } from "./materialize.ts";
import { captureAcrossBrowsers, type MatrixInput } from "./matrix.ts";
import { parseModesAllowlist } from "./modes.ts";
import { persistCapture, type PipelineTables } from "./pipeline.ts";
import type { CaptureProgress } from "./progress.ts";
import { fanOutCapture } from "./shards/fan-out.ts";
import { resolveViewports } from "./sizing.ts";
import { detectUnstableRenders } from "./stability.ts";
import { storybookUrlSource } from "./storybook-urls.ts";
import { StorybookAdapter } from "./storybook.ts";
import { switchStoriesFor } from "./switch-stories.ts";
import { loadTarget } from "./target.ts";
import { offeredTargets } from "./targets.ts";
import { runProjectTests } from "./tests.ts";

/** Table handles required by the orchestrator. */
export type OrchestratorTables = BuildTables &
  ProjectTables &
  PipelineTables &
  CaptureAttemptTables &
  CaptureLogTables;

/** Inputs for running a capture job against a Storybook build. */
export interface CaptureJobOptions {
  db: DatabaseAdapter;
  tables: OrchestratorTables;
  storage: StorageAdapter;
  runner: CaptureRunner;
  scratchDir: string;
  /** Entry and size caps of the zip extraction (`maxZipEntries`, `maxUnzippedBytes`); built-in defaults when unset. */
  limits?: ExtractionLimits | undefined;
  viewports?: Viewport[];
  logger?: Logger;
  /** Server secret for decrypting webhook secrets at send time. */
  secret?: SecretInput;
  /** Design providers validating declared design links; none ⇒ links are not extracted. */
  design?: DesignProvider[];
  /**
   * Notifier providers: a project's git channels confirm a default-branch claim with the host
   * (`defaultBranchStanding`). None ⇒ every claim is unverified.
   */
  notifiers?: readonly NotifierProvider[] | undefined;
  /** The server's git connections: approved repository links confirm a default-branch claim too (ADR 0054). */
  gitConnections?: GitConnectionModel | undefined;
  /** The resolved public origin (ADR 0007, decision 6); targets that need a URL wait for it. */
  publicOrigin?: (() => Promise<string | undefined>) | undefined;
  /** Render budget override (tests use a short fuse). */
  renderTimeoutMs?: number | undefined;
  /**
   * Target captures (story x viewport x engine) per shard. Unset turns sharding off; a build of up
   * to twice this size still runs as one shard, in this process, exactly as without sharding.
   */
  shardSize?: number | undefined;
  /**
   * Puts a job on the capture queue. Sharding needs it to hand the shards out; without it every
   * build runs in one piece.
   */
  enqueue?: ((job: ShardJob) => Promise<void>) | undefined;
  /**
   * The operator's veto of story switching (`testing.switchStories: false`, ADR 0052 decision 2):
   * a project's `switchStories` setting is then ignored.
   */
  switchStoriesVetoed?: boolean | undefined;
}

/** A shard job: the build and the `capture_shards` row to render. */
export interface ShardJob {
  buildId: string;
  shard: string;
  reqId?: string | undefined;
  traceparent?: string | undefined;
}

/** Parser over the configured design providers, or undefined when there are none. */
function designParser(providers: DesignProvider[] | undefined): DiscoverOptions["parseDesignUrl"] {
  if (!providers || providers.length === 0) return undefined;
  return (raw) => parseDesignUrl(providers, raw)?.ref ?? null;
}

/** What a capture job reports: counts for the attempt row, and how many shards it handed out. */
export interface CaptureSummary {
  storyCount: number;
  failedCount: number;
  /** Set when the build was split: the shards are still to run and this job did not finish it. */
  shards?: number;
}

/** Pointer to the attempt row owning this run's log history. */
export interface CaptureAttemptRef {
  id: string;
  attemptNo: number;
  projectId: string;
}

/** Inputs for running a capture job against a Storybook build. */
export interface CaptureJobInput {
  buildId: string;
  reqId?: string;
  /**
   * W3C `traceparent` from the enqueueing request or queue payload.
   * Continues the inbound trace instead of starting a root span.
   */
  traceparent?: string;
  /** Attempt row owning this run; when omitted no per-attempt logs are stored. */
  attempt?: CaptureAttemptRef;
  /** Recorder mirroring phase logs into the attempt's log history. */
  recordLog?: AttemptLogRecorder;
  /** Reports render and persist progress to the job's lease, apart from logging. */
  progress?: CaptureProgress | undefined;
}
/**
 * Run the full capture for a build: extract, render, persist, and finalize.
 *
 * The run executes inside a `capture.job` span (continuing `input.traceparent`
 * when present) with one child span per pipeline phase.
 *
 * @param input - Build id plus the originating request id.
 * @param options - Adapters, scratch dir, viewports, and logger.
 * @returns Story and blocking-failure counts for the attempt row.
 */
export async function executeCaptureJob(
  input: CaptureJobInput,
  options: CaptureJobOptions,
): Promise<CaptureSummary> {
  const builds = new BuildModel(options.db, options.tables, options.logger);
  const loaded = await loadTarget(options, input.buildId);
  const { project } = loaded;
  // Before anything reads `isDefault`: the claim is checked with the git host (ADR 0009).
  const build =
    loaded.build.status === "cancelled"
      ? loaded.build
      : await settleBranchStanding({ ...options, builds }, loaded);
  return await withSpan(
    "capture.job",
    async () => {
      const { result, timings } = await runWithTimings(
        async () => await runCapturePhases(input, options, builds, build, project),
      );
      options.logger
        ?.child({ buildId: build.id, ...(input.reqId ? { reqId: input.reqId } : {}) })
        ?.info({ timings: roundedTimings(timings) }, "capture timings");
      return result;
    },
    {
      "storyshelf.build_id": build.id,
      ...(input.reqId ? { "storyshelf.req_id": input.reqId } : {}),
      ...(input.attempt ? { "storyshelf.attempt_no": input.attempt.attemptNo } : {}),
    },
    parentContext(input.traceparent),
  );
}

/**
 * Persist the extracted statics unless publishing already did: a build with a
 * `storybook/manifest.json` has its files in the content store, so writing them again is waste.
 */
async function persistStaticsOnce(
  options: CaptureJobOptions,
  projectId: string,
  buildId: string,
  storybookDir: string,
  recordLog: CaptureJobInput["recordLog"],
  logger: Logger | undefined,
): Promise<void> {
  if (await options.storage.exists(`${storybookDirKey(projectId, buildId)}/manifest.json`)) {
    logger?.info("storybook statics already persisted; skipped");
    await emitAttemptLog(recordLog, logger, "info", "storybook statics already persisted");
    return;
  }
  const staticsStart = performance.now();
  await timed(
    "capture.persist-statics",
    async () =>
      await withSpan("capture.persist-statics", async () => {
        await persistStorybookStatics(
          options.storage,
          storybookDir,
          projectId,
          buildId,
          options.db,
        );
      }),
  );
  const durationMs = Math.round(performance.now() - staticsStart);
  logger?.info({ durationMs }, "storybook statics persisted");
  await emitAttemptLog(recordLog, logger, "info", "storybook statics persisted", { durationMs });
}

/** Execute the phase pipeline inside the `capture.job` span. */
async function runCapturePhases(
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
  await builds.setStatus(build.id, "capturing");

  const startTime = performance.now();
  let extractedDir: string | undefined;
  // Statics are persisted to storage once extracted; the copy on disk is only scratch. Removed as
  // soon as rendering ends (before persist, so no I/O sits between the build's final status and the
  // status fan-out) or on any failure, whichever comes first.
  let scratchPending = true;
  const cleanScratch = async (): Promise<void> => {
    if (scratchPending) {
      scratchPending = false;
      await removeJobScratch(options.scratchDir, project.id, build.id, logger);
    }
  };
  try {
    const extractStart = performance.now();
    extractedDir = await timed(
      "capture.extract",
      async () =>
        await withSpan("capture.extract", async () => {
          return await prepareStorybook(options.storage, options.scratchDir, project.id, build.id, {
            limits: options.limits,
          });
        }),
    );
    const extractDuration = performance.now() - extractStart;
    logger?.info({ durationMs: Math.round(extractDuration) }, "storybook extracted");
    await emitAttemptLog(input.recordLog, logger, "info", "storybook extracted", {
      durationMs: Math.round(extractDuration),
    });

    // Persist the extracted statics to storage so the published Storybook
    // (`storybookDir`) can be served after the scratch dir is cleaned up.
    // Copy to a const: closures below need the narrowed string type.
    const storybookDir: string = extractedDir;
    await persistStaticsOnce(options, project.id, build.id, storybookDir, input.recordLog, logger);

    const adapter = new StorybookAdapter();
    const discovered = await adapter.discover(extractedDir, {
      parseDesignUrl: designParser(options.design),
    });
    logInvalidDesigns(logger, discovered);
    // Resolve viewports via single helper (project JSON → server override → default)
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
    // Opt-in `.test()` runs: a failing test fails the build like a failing play function.
    const testRun = await runProjectTests({
      runner: options.runner,
      builds,
      build,
      project,
      storybookDir,
      stories: discovered,
      target: browsers[0] ?? "chromium",
      storybookUrl,
      logger,
      recordLog: input.recordLog,
    });

    // A big build is planned into shards that other workers render; this job's part ends there.
    const fanned = await fanOutCapture({
      options,
      input,
      build,
      project,
      stories,
      viewports,
      browsers,
      logger,
      testFailed: testRun.blocking,
    });
    if (fanned) {
      await cleanScratch();
      return fanned;
    }

    const matrixInput: MatrixInput = {
      db: options.db,
      storage: options.storage,
      tables: options.tables,
      runner: options.runner,
      recordLog: input.recordLog,
      progress: input.progress,
      build,
      project,
      stories,
      viewports,
      storybookDir,
      browsers,
      affectedPaths: affectedPathsFor(build),
      renderTimeoutMs: options.renderTimeoutMs,
      storybookUrl,
      logger,
      switchStories: switchStoriesFor(project, {
        vetoed: options.switchStoriesVetoed === true,
        runner: options.runner,
        log: (message, fields) => {
          logger?.info(fields, message);
        },
      }),
    };
    const renderStart = performance.now();
    const matrix = await timed(
      "capture.render",
      async () =>
        await withSpan("capture.render", async () => await captureAcrossBrowsers(matrixInput), {
          "storyshelf.browsers": browsers.join(","),
        }),
    );
    const result = { captures: matrix.captures, failures: matrix.failures };
    const renderDuration = performance.now() - renderStart;
    logger?.info(
      { durationMs: Math.round(renderDuration), storyCount: stories.length, browsers },
      "stories rendered",
    );
    await emitAttemptLog(input.recordLog, logger, "info", "stories rendered", {
      durationMs: Math.round(renderDuration),
      storyCount: stories.length,
      rendered: matrix.renderCount,
    });

    const {
      blocking: blockingFailed,
      flaky: flakyFailed,
      a11y: a11yFailed,
    } = classifyFailures(stories, result.failures);
    for (const id of testRun.blocking) blockingFailed.add(id);

    const persistStart = performance.now();
    await timed(
      "capture.persist",
      async () =>
        await withSpan("capture.persist", async () => {
          await persistCapture(
            {
              db: options.db,
              tables: options.tables,
              storage: options.storage,
              images: options.runner.images,
              project,
              build,
              viewports,
              captures: result.captures,
              inherited: matrix.inherited,
              browsers,
              logger,
              recordLog: input.recordLog,
              progress: input.progress,
              secret: options.secret,
            },
            blockingFailed,
            flakyFailed,
            a11yFailed,
            async () => {
              await detectUnstableRenders(matrixInput);
            },
          );
        }),
    );
    await cleanScratch();
    const persistDuration = performance.now() - persistStart;
    logger?.info({ durationMs: Math.round(persistDuration) }, "capture persisted");
    await emitAttemptLog(input.recordLog, logger, "info", "capture persisted", {
      durationMs: Math.round(persistDuration),
    });

    const totalDuration = performance.now() - startTime;
    logger?.info({ durationMs: Math.round(totalDuration) }, "capture completed");
    await emitAttemptLog(input.recordLog, logger, "info", "capture completed", {
      durationMs: Math.round(totalDuration),
    });
    return { storyCount: stories.length, failedCount: blockingFailed.size };
  } catch (error) {
    // Abandoned at its deadline: a redelivery may own the scratch and the build, so write nothing.
    if (error instanceof JobAbortedError) throw error;
    await cleanScratch();
    const totalDuration = performance.now() - startTime;
    logger?.error({ durationMs: Math.round(totalDuration), err: error }, "capture failed");
    await emitAttemptLog(input.recordLog, logger, "error", "capture failed", {
      durationMs: Math.round(totalDuration),
    });
    await builds.setStatus(build.id, "failed").catch((markError: unknown) => {
      logger?.error({ err: markError }, "failed to mark build failed after capture error");
    });
    throw error;
  }
}
