/**
 * The terminal path for a capture job the forked parent gave up on because the child kept dying on
 * it (ADR 0005 phase 3). The child never got to record the failure, so the parent writes it: the
 * build fails, or, for a shard, the shard row fails and the build is reduced like any other end.
 */
import { BuildModel } from "../models/build.ts";
import { CaptureAttemptModel } from "../models/capture-attempt.ts";
import { CaptureShardModel } from "../models/capture-shard.ts";
import { jobHoldOf } from "../models/job-hold.ts";
import { ProjectModel } from "../models/project.ts";
import type { Build } from "../schema/build.ts";
import type { CaptureAttempt } from "../schema/capture-attempt.ts";
import type { Project } from "../schema/project.ts";
import { heldDeps, type DispatchDeps } from "./dispatch.ts";
import { finalizedCounts, reduceBuild, type FinalSummary } from "./shards/reduce.ts";

/** What {@link failCrashedCapture} did. */
export type CrashFailureOutcome =
  /** The build was failed. */
  | "failed"
  /** The shard was failed; other shards are still open, and the last of them finishes the build. */
  | "shard-failed"
  /** The shard was the last one open: the build was finalized (failed, with this shard's stories). */
  | "finalized"
  /** The build had already ended (or is gone): nothing to do. */
  | "skipped";

/**
 * Fail a capture job that crashed its worker past its retries. Safe to call for a build that has
 * since ended: it is left alone.
 */
export async function failCrashedCapture(
  shared: DispatchDeps,
  job: {
    buildId: string;
    shard?: string | undefined;
    jobId?: string | undefined;
    receipt?: string | undefined;
  },
  error: string,
): Promise<CrashFailureOutcome> {
  const deps = heldDeps(shared, jobHoldOf(shared.db, job, shared.logger));
  const outcome = job.shard
    ? await failShard(deps, job.buildId, job.shard, error)
    : await failBuild(deps, job.buildId, job.jobId, error);
  if (outcome !== "skipped") {
    deps.logger.error(
      { buildId: job.buildId, shard: job.shard, outcome, error },
      "capture kept crashing its worker; failed it",
    );
  }
  return outcome;
}

/** The build model bounded by the hook run's hold on its job. */
function heldBuilds(deps: DispatchDeps): BuildModel {
  return new BuildModel(deps.db, deps.tables, deps.logger, deps.jobOptions.hold);
}

async function failBuild(
  deps: DispatchDeps,
  buildId: string,
  jobId: string | undefined,
  error: string,
): Promise<CrashFailureOutcome> {
  if (jobId !== undefined) {
    return await failOwnedBuild(deps, buildId, jobId, error);
  }
  const loaded = await load(deps, buildId);
  if (!loaded || (loaded.build.status !== "capturing" && loaded.build.status !== "pending")) {
    return "skipped";
  }
  await closeOpenAttempts(deps, buildId, error);
  await heldBuilds(deps).setStatus(buildId, "failed");
  await deps.buildState.request(buildId);
  return "failed";
}

/**
 * The build fails only while this job's run owns it (`builds.capture_job_id`). A hook that runs
 * after the build was reset and queued again names a job the build no longer points at, so the
 * newer run is left alone; a build no run owns (null) is never failed here.
 */
async function failOwnedBuild(
  deps: DispatchDeps,
  buildId: string,
  jobId: string,
  error: string,
): Promise<CrashFailureOutcome> {
  const { applied, build } = await failOwned(deps, buildId, jobId);
  // A retry of a hook that failed part-way: this job already failed the build, so finish the cleanup.
  const retry = !applied && build?.status === "failed" && build.captureJobId === jobId;
  if (!applied && !retry) {
    deps.logger.info(
      { buildId, jobId, ownerJobId: build?.captureJobId ?? null, status: build?.status },
      "crashed capture no longer owns its build; left it alone",
    );
    return "skipped";
  }
  const closed = await closeRunAttempts(deps, buildId, build, error);
  if (retry && closed === 0) {
    return "skipped"; // nothing was left to do: the first pass finished
  }
  await deps.buildState.request(buildId);
  return "failed";
}

/** The conditional failure of {@link failOwnedBuild}; throws when this hook run was taken over. */
async function failOwned(
  deps: DispatchDeps,
  buildId: string,
  jobId: string,
): ReturnType<BuildModel["failIfOwnedBy"]> {
  const outcome = await heldBuilds(deps).failIfOwnedBy(buildId, jobId);
  if (!outcome.applied) await deps.jobOptions.hold?.check();
  return outcome;
}

/** Close the attempts that began before the build was failed: a newer run's are left open. */
async function closeRunAttempts(
  deps: DispatchDeps,
  buildId: string,
  failed: Build | null,
  error: string,
): Promise<number> {
  return await closeOpenAttempts(deps, buildId, error, Date.parse(failed?.updatedAt ?? ""));
}

async function failShard(
  deps: DispatchDeps,
  buildId: string,
  shardId: string,
  error: string,
): Promise<CrashFailureOutcome> {
  const { hold } = deps.jobOptions;
  const shards = new CaptureShardModel(deps.db, undefined, hold);
  if (!(await shards.get(shardId))) {
    return "skipped"; // a retry cleared the plan's rows: this hook belongs to a run that is over
  }
  await shards.fail(shardId, error);
  await hold?.check();
  return await endAfterShard(deps, shards, { buildId, shardId }, error);
}

/** The shard is recorded as failed: end the build if it was the last one, or close its attempt. */
async function endAfterShard(
  deps: DispatchDeps,
  shards: CaptureShardModel,
  target: { buildId: string; shardId: string },
  error: string,
): Promise<CrashFailureOutcome> {
  const loaded = await load(deps, target.buildId);
  if (!loaded) {
    return "skipped";
  }
  if (loaded.build.status !== "capturing") {
    return await closeAfterEnd(deps, shards, loaded.build, target, error);
  }
  return await reduceAfterFailure(deps, loaded, error);
}

/**
 * The build left `capturing`. A shard that failed finalizes it as `failed`, and the attempt closes
 * `failed` with this hook's error; a cancel (common while shards run) closes it `cancelled` with no
 * error, so it is not left open; any other end (a later decision) is not this hook's to record.
 */
async function closeAfterEnd(
  deps: DispatchDeps,
  shards: CaptureShardModel,
  build: Build,
  target: { buildId: string; shardId: string },
  error: string,
): Promise<CrashFailureOutcome> {
  if (build.status === "failed") {
    return await closeEndedAttempt(deps, shards, target, "failed", error);
  }
  if (build.status === "cancelled") {
    return await closeEndedAttempt(deps, shards, target, "cancelled");
  }
  deps.logger.debug(
    { buildId: target.buildId, shardId: target.shardId, status: build.status },
    "crashed shard's build ended another way; attempt left alone",
  );
  return "skipped";
}

/** The build is still capturing: the failed shard may have been its last open one. */
async function reduceAfterFailure(
  deps: DispatchDeps,
  loaded: { build: Build; project: Project },
  error: string,
): Promise<CrashFailureOutcome> {
  const summary = await reduceBuild({ options: deps.jobOptions, ...loaded });
  if (!summary) {
    return "shard-failed";
  }
  await closeFinalized(deps, loaded, summary, error);
  return "finalized";
}

/**
 * The build left `capturing` already: an earlier pass of this hook finalized it (or the last
 * sibling did) but may not have closed the attempt, and a retry must not leave it open forever. The
 * plan's attempt is closed if it is still open, and `reduceBuild` is never run again. The shard row
 * fences the run: a retry or recovery clears the plan's rows and writes new ones, so a hook that
 * arrives after that finds its shard gone and leaves the newer run's attempt alone.
 */
async function closeEndedAttempt(
  deps: DispatchDeps,
  shards: CaptureShardModel,
  target: { buildId: string; shardId: string },
  status: "failed" | "cancelled",
  error?: string,
): Promise<CrashFailureOutcome> {
  // The counts the first pass would have recorded, rebuilt (not by reducing the ended build
  // again). Done first, so the open check below sits right before the write.
  const counts =
    status === "failed"
      ? await finalizedCounts(shards, target.buildId)
      : { storyCount: 0, failedCount: 0 };
  const open = await openAttemptOfRun(deps, shards, target);
  if (!open) {
    return "skipped"; // nothing was left to close, or the run is not this hook's
  }
  // One conditional write: a close that landed since the read (a finished run, a cancel) wins.
  const closed = await new CaptureAttemptModel(deps.db, deps.tables).closeIfOpen(
    open.id,
    status,
    error,
    counts,
  );
  if (!closed) {
    return "skipped";
  }
  await deps.buildState.request(target.buildId);
  return "finalized";
}

/** The plan's attempt, when the hook's own shard failed in that plan and the attempt is still open. */
async function openAttemptOfRun(
  deps: DispatchDeps,
  shards: CaptureShardModel,
  target: { buildId: string; shardId: string },
): Promise<CaptureAttempt | undefined> {
  // The plan first: a retry writes its new plan only after clearing the old rows, so a shard that
  // is still there after this read belongs to the plan that was read.
  const plan = await shards.plan(target.buildId);
  const shard = await shards.get(target.shardId);
  // Only a shard that really ended `failed` closes an attempt: `fail` leaves a `done` shard alone
  // (a duplicate delivery), and the worker that finalized the build closes its attempt itself.
  if (!plan?.attemptId || shard?.status !== "failed") {
    return undefined;
  }
  return await openAttemptOf(deps, target.buildId, plan.attemptId);
}

/** The build's attempt `attemptId`, when it is still queued or running. */
async function openAttemptOf(
  deps: DispatchDeps,
  buildId: string,
  attemptId: string,
): Promise<CaptureAttempt | undefined> {
  const attempts = await new CaptureAttemptModel(deps.db, deps.tables).listByBuild(buildId);
  return attempts.find(
    (attempt) =>
      attempt.id === attemptId && (attempt.status === "queued" || attempt.status === "running"),
  );
}

/** The crashed shard was the last one: close the plan's attempt and report the build's end. */
async function closeFinalized(
  deps: DispatchDeps,
  loaded: { build: Build; project: Project },
  summary: FinalSummary,
  error: string,
): Promise<void> {
  if (summary.attemptId) {
    await new CaptureAttemptModel(deps.db, deps.tables).markFinished(
      summary.attemptId,
      "failed",
      error,
      summary,
    );
  }
  await deps.buildState.request(loaded.build.id);
}

async function load(
  deps: DispatchDeps,
  buildId: string,
): Promise<{ build: Build; project: Project } | null> {
  const build = await new BuildModel(deps.db, deps.tables).get(buildId);
  const project = build ? await new ProjectModel(deps.db, deps.tables).get(build.projectId) : null;
  return build && project ? { build, project } : null;
}

async function closeOpenAttempts(
  deps: DispatchDeps,
  buildId: string,
  error: string,
  startedBefore = Number.POSITIVE_INFINITY,
): Promise<number> {
  const attempts = new CaptureAttemptModel(deps.db, deps.tables);
  const open = (await attempts.listByBuild(buildId)).filter(
    (attempt) =>
      (attempt.status === "queued" || attempt.status === "running") &&
      Date.parse(attempt.createdAt) <= startedBefore,
  );
  await Promise.all(
    open.map(async (attempt) => await attempts.markFinished(attempt.id, "failed", error)),
  );
  return open.length;
}
