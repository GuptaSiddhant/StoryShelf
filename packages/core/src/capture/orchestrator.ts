import type { Logger } from "pino";
import type { CaptureRunner } from "../adapters/capture-runner.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { DesignProvider } from "../adapters/design.ts";
import type { NotifierProvider } from "../adapters/notifier/provider.ts";
import type { StorageAdapter } from "../adapters/storage.ts";
import type { Viewport } from "../adapters/story-source.ts";
import { BuildModel, type BuildTables } from "../models/build.ts";
import type { AttemptLogRecorder, CaptureAttemptTables } from "../models/capture-attempt.ts";
import type { CaptureLogTables } from "../models/capture-log.ts";
import type { GitConnectionModel } from "../models/git-connection.ts";
import type { JobHold } from "../models/job-hold.ts";
import type { ProjectTables } from "../models/project.ts";
import type { ExtractionLimits } from "../publish/limits.ts";
import { parentContext, withSpan } from "../tracing.ts";
import type { SecretInput } from "../utils/encrypt.ts";
import { roundedTimings, runWithTimings } from "../utils/timing.ts";
import { settleBranchStanding } from "./branch-standing.ts";
import { runCapturePhases } from "./capture-phases.ts";
import type { PipelineTables } from "./pipeline.ts";
import type { CaptureProgress } from "./progress.ts";
import { loadTarget } from "./target.ts";

/** Table handles required by the orchestrator. */
export type OrchestratorTables = BuildTables &
  ProjectTables &
  PipelineTables &
  CaptureAttemptTables &
  CaptureLogTables;

/** Inputs for running a capture job against a Storybook build. */
export interface CaptureJobOptions {
  db: DatabaseAdapter;
  /** The running job's hold: what this run writes applies only while it lasts (#1192). Set per job. */
  hold?: JobHold | undefined;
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
  /**
   * The operator's veto of story switching (`testing.switchStories: false`, ADR 0052 decision 2):
   * a project's `switchStories` setting is then ignored.
   */
  switchStoriesVetoed?: boolean | undefined;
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
}

/** A shard job: the build and the `capture_shards` row to render. */
export interface ShardJob {
  buildId: string;
  shard: string;
  reqId?: string | undefined;
  traceparent?: string | undefined;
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
  /**
   * Whether a failure now is the last word. A queue that redelivers failed jobs passes false until
   * its retries are used up, so a run that will be retried does not fail the build.
   */
  final?: boolean | undefined;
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
  const builds = new BuildModel(options.db, options.tables, options.logger, options.hold);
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
        .info({ timings: roundedTimings(timings) }, "capture timings");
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
