/** `poll` / `ack` / `nack` of the database queue: claim, finish and retry-with-backoff of attempts. */
import type { PollableJob } from "../../adapters/capture-queue.ts";
import { isTerminalJob, parseAttemptRowId } from "../../models/capture-job.ts";
import type { CaptureJobRow } from "../../schema/capture-job.ts";
import { claimNext } from "./claim.ts";
import { isoAt } from "./clock.ts";
import { finishJob } from "./single-flight.ts";
import type { DatabaseJob, QueueRuntime } from "./types.ts";

/** Longest a nack may delay a retry; larger delays are clamped. */
export const MAX_NACK_DELAY_MS = 60 * 60_000;

/** Options of `nack`, as `PollableCaptureQueue` defines them. */
export interface NackOptions {
  requeue?: boolean;
  delayMs?: number;
  error?: string;
}

/**
 * Claim one job. Probes once; with `waitMs`, an empty probe waits for a local enqueue (or the
 * timeout) and probes once more only when woken, so an idle wait costs a single probe.
 */
export async function pollJob(
  rt: QueueRuntime,
  options?: { waitMs?: number },
): Promise<DatabaseJob | null> {
  const since = rt.wake.version();
  rt.pollVersion = since;
  const job = await claimNext(rt);
  const waitMs = options?.waitMs ?? 0;
  if (job !== null || waitMs <= 0) {
    return job;
  }
  return (await rt.wake.wait(waitMs, since)) ? await claimNext(rt) : null;
}

/**
 * The attempt succeeded: its row and the job row become `done`. The job stays as it is when it was
 * cancelled, has failed, or is on a later attempt: a holder whose lease ran out and was taken over
 * only records on its own row that it finished (#1192).
 */
export async function ackJob(rt: QueueRuntime, job: PollableJob): Promise<void> {
  const ref = attemptRef(job);
  const row = await rt.model.get(ref.jobId);
  if (row !== null && row.status !== "cancelled") {
    // The attempt ends with the job, in one commit: a failed end keeps the lease, so it is redelivered.
    await finishJob(rt, row, "done", null, { id: ref.receipt });
    return;
  }
  await rt.model.finishAttempt(ref.receipt, "done", isoAt(rt));
}

/**
 * The attempt failed. Only the current holder settles the job: a holder whose attempt was taken
 * over (its row is no longer `running`, or the job moved on to a later attempt) writes nothing, so a
 * stale holder can never requeue or fail a job another instance is running. The reads here save a
 * write; the attempt number in each write is what decides.
 */
export async function nackJob(
  rt: QueueRuntime,
  job: PollableJob,
  options: NackOptions = {},
): Promise<void> {
  const ref = attemptRef(job);
  if ((await rt.model.get(ref.receipt))?.status !== "running") {
    return;
  }
  const row = await rt.model.get(ref.jobId);
  const current = isCurrent(row, ref.attempt) ? row : null;
  if (current !== null && endsForGood(current, options)) {
    await failForGood(rt, current, ref.receipt, options);
    return;
  }
  await (current === null
    ? rt.model.finishAttempt(ref.receipt, "failed", isoAt(rt), options.error ?? null)
    : settleFailure(rt, current, ref.receipt, options));
}

/** Whether `row` is open and still on `attempt`. */
function isCurrent(row: CaptureJobRow | null, attempt: number): row is CaptureJobRow {
  return row !== null && !isTerminalJob(row) && row.attempt === attempt;
}

/** The job fails for good: its attempt ends in the same commit, so a failed end keeps the lease. */
async function failForGood(
  rt: QueueRuntime,
  row: CaptureJobRow,
  receipt: string,
  options: NackOptions,
): Promise<void> {
  await finishJob(rt, row, "failed", options.error ?? "failed", {
    id: receipt,
    error: options.error ?? null,
  });
}

/** Whether a nack ends the job as `failed` (no cancel asked, and no retry left or wanted). */
function endsForGood(row: CaptureJobRow, options: NackOptions): boolean {
  return (
    row.cancelRequestedAt === null && (options.requeue === false || row.attempt >= row.maxAttempts)
  );
}

/**
 * Cancelled, or retried after `delayMs` (clamped to `[0, MAX_NACK_DELAY_MS]`). The attempt ends with
 * the job's move, in one commit where the database has transactions and after it otherwise, so an
 * instance that dies in between leaves a job somebody picks up (#1192).
 */
async function settleFailure(
  rt: QueueRuntime,
  row: CaptureJobRow,
  receipt: string,
  options: NackOptions,
): Promise<void> {
  const { jobId, attempt: held } = row;
  const error = options.error ?? null;
  if (row.cancelRequestedAt !== null) {
    await endCancelled(rt, { jobId, held, receipt, error });
    return;
  }
  const delayMs = Math.min(Math.max(options.delayMs ?? 0, 0), MAX_NACK_DELAY_MS);
  const visibleAt = isoAt(rt, delayMs);
  await rt.model.retryAttempt(receipt, { jobId, held, visibleAt, error }, isoAt(rt));
}

/** A cancel was asked for: the job ends `cancelled`, with no successor and no `onEnded`. */
async function endCancelled(
  rt: QueueRuntime,
  end: { jobId: string; held: number; receipt: string; error: string | null },
): Promise<void> {
  const { jobId, held, receipt, error } = end;
  const attempt = { id: receipt, status: "failed", error } as const;
  const now = isoAt(rt);
  const ended = await rt.model.endJob(jobId, { status: "cancelled", error, held, attempt }, now);
  if (ended !== null) return;
  await rt.model.finishJob(jobId, "cancelled", now, error, held);
  await rt.model.finishAttempt(receipt, "failed", now, error);
}

/** Longest a job handed back stays out of the queue unless the caller asks otherwise. */
const DEFAULT_HAND_BACK_DELAY_MS = 30_000;

/**
 * Give a claimed job back without spending an attempt (see `PollableCaptureQueue.handBack`). Only
 * the current holder can: a stale holder writes nothing. A job whose cancel was asked is not handed
 * back: it ends `cancelled`, as its holder's nack would have ended it (a cancel that lands while a
 * draining shutdown releases the job, #912).
 */
export async function handBackJob(
  rt: QueueRuntime,
  job: PollableJob,
  options: { delayMs?: number; reason?: string } = {},
): Promise<void> {
  const ref = attemptRef(job);
  const row = await rt.model.get(ref.jobId);
  if (row !== null && row.cancelRequestedAt !== null) {
    await nackJob(rt, job, { requeue: false, error: "cancelled" });
    return;
  }
  const delayMs = Math.min(
    Math.max(options.delayMs ?? DEFAULT_HAND_BACK_DELAY_MS, 0),
    MAX_NACK_DELAY_MS,
  );
  await rt.model.handBack(ref.jobId, ref.attempt, isoAt(rt, delayMs), isoAt(rt));
}

/** The attempt a polled job refers to, from its receipt (`<jobId>:<attempt>`). */
export function attemptRef(job: PollableJob): { receipt: string; jobId: string; attempt: number } {
  const parsed = job.receipt === undefined ? null : parseAttemptRowId(job.receipt);
  if (parsed === null || job.receipt === undefined) {
    throw new Error("not a database queue job: missing or malformed receipt");
  }
  return { receipt: job.receipt, ...parsed };
}
