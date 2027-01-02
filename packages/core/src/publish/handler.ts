import type { DatabaseAdapter } from "../adapters/database.ts";
/** The `publish` job handler of the consumer (ADR 0006, decision 10): publish a stored zip, then complete the build. */
import type { StorageAdapter } from "../adapters/storage.ts";
import type { ConsumerJob, KindHandler } from "../jobs/consumer/types.ts";
import type { Logger } from "../logger.ts";
import { BuildModel } from "../models/build.ts";
import { jobHoldOf, rethrowIfAbandoned, type JobHold } from "../models/job-hold.ts";
import { storybookDir, storybookZipPath } from "../utils/paths.ts";
import type { PublishCompleter } from "./complete.ts";
import { ZipLimitError, type ExtractionLimits } from "./limits.ts";
import { publishStoredZip } from "./run.ts";

/** What {@link createPublishHandler} needs. */
export interface PublishHandlerOptions {
  db: DatabaseAdapter;
  storage: StorageAdapter;
  scratchDir: string;
  limits: ExtractionLimits;
  completer: PublishCompleter;
  logger: Logger;
}

/** A `publish` job needs the build to publish. */
function hasBuild(job: ConsumerJob): boolean {
  return typeof job.buildId === "string" && job.buildId.length > 0;
}

/**
 * The handler. Resolving acks the job. A zip that breaks a cap is a final answer (retrying cannot
 * help): the build is failed and the job acked. Any other error is retried by the consumer, and
 * the build is failed on the last attempt. A redelivery after a lost lease repeats the extraction
 * (same keys) and leaves an already accepted build alone.
 */
export function createPublishHandler(options: PublishHandlerOptions): KindHandler {
  // One abort controller per running attempt: a cancel aborts it, like a passed deadline does.
  const running = new Map<string, AbortController>();
  return {
    accepts: hasBuild,
    run: async (job, context) => {
      // Registered first: a cancel that arrives while the build is being read still stops the run.
      const controller = new AbortController();
      running.set(keyOf(job), controller);
      try {
        const signal = AbortSignal.any([context.signal, controller.signal]);
        await runPublish(options, job, { ...context, signal });
      } finally {
        // Only this run's own controller: a reclaimed attempt may have registered a newer one.
        if (running.get(keyOf(job)) === controller) running.delete(keyOf(job));
      }
    },
    // oxlint-disable-next-line eslint/require-await -- the interface is async; aborting is synchronous
    cancel: async (job) => {
      running.get(keyOf(job))?.abort(new Error("publish cancelled"));
    },
  };
}

async function runPublish(
  options: PublishHandlerOptions,
  job: ConsumerJob,
  context: { logger: Logger; touch: () => void; signal: AbortSignal },
): Promise<void> {
  const build = await new BuildModel(options.db).get(job.buildId);
  if (!build) {
    context.logger.warn("build is gone; dropping publish job");
    return;
  }
  context.signal.throwIfAborted();
  await publishOnce(options, job, context, build.projectId);
}

/** The key a job is tracked under while it runs: its row (else its build) and its attempt. */
function keyOf(job: ConsumerJob): string {
  return `${job.jobId ?? job.buildId}#${job.attempt ?? 1}`;
}

async function publishOnce(
  options: PublishHandlerOptions,
  job: ConsumerJob,
  context: { logger: Logger; touch: () => void; signal: AbortSignal },
  projectId: string,
): Promise<void> {
  const { completer, storage, scratchDir, limits, db } = options;
  const hold = jobHoldOf(db, job, context.logger);
  try {
    await publishStoredZip(
      {
        storage,
        scratchDir,
        limits,
        db,
        logger: context.logger,
        touch: touchUnlessAborted(context),
        signal: context.signal,
      },
      { projectId, buildId: job.buildId },
    );
  } catch (error) {
    if (!(await alreadyPublished(storage, { projectId, buildId: job.buildId }, context))) {
      // Resolves only for a cap breach (final); every other outcome throws.
      await settleFailure(options, job, { error, signal: context.signal, hold });
      return;
    }
  }
  context.signal.throwIfAborted();
  await completer.complete(job.buildId, { ok: true }, hold);
}

/**
 * Whether an earlier attempt published the build and deleted its zip while this one was starting or
 * reading it: the manifest, written last, is committed and the zip is gone. What this attempt could
 * not read is then no failure, and the build is completed as published (#1192).
 */
async function alreadyPublished(
  storage: StorageAdapter,
  target: { projectId: string; buildId: string },
  context: { logger: Logger; signal: AbortSignal },
): Promise<boolean> {
  context.signal.throwIfAborted();
  const { projectId, buildId } = target;
  const published =
    !(await storage.exists(storybookZipPath(projectId, buildId))) &&
    (await storage.exists(`${storybookDir(projectId, buildId)}/manifest.json`));
  if (published) context.logger.info("an earlier attempt already published the build");
  return published;
}

/**
 * A failed publication: a cap breach is final, the last attempt fails the build, any other error is
 * rethrown for a retry. Past its deadline the attempt writes nothing: the lease lapses and the
 * redelivery (or the `exhausted` hook, when none is left) settles the build.
 */
async function settleFailure(
  options: PublishHandlerOptions,
  job: ConsumerJob,
  failure: { error: unknown; signal: AbortSignal; hold: JobHold | undefined },
): Promise<void> {
  const { error, signal, hold } = failure;
  const permanent = error instanceof ZipLimitError;
  if (signal.aborted) {
    throw error;
  }
  await rethrowIfAbandoned(error, hold);
  if (permanent || (job.attempt ?? 1) >= (job.maxAttempts ?? 1)) {
    await options.completer.complete(job.buildId, { ok: false, error: messageOf(error) }, hold);
  }
  if (!permanent) {
    throw error;
  }
}

/** Publishing reports progress after extraction and after persisting: past the deadline the next report stops it. */
function touchUnlessAborted(context: { touch: () => void; signal: AbortSignal }): () => void {
  return () => {
    context.signal.throwIfAborted();
    context.touch();
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
