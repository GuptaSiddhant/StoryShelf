/**
 * Single-flight job kinds (ADR 0040): at most one non-terminal job per `activeKey`, enforced by the
 * unique `capture_jobs.active_key` column rather than by a check before the insert.
 *
 * A request for a key that is already held is never lost and never doubled:
 *
 * - the holder is `queued`: it reads the current state when it runs, so the request is covered;
 * - the holder is `running` (or `exhausting`, its lease lost and its hook running): it may have
 *   read the state before this change, so a marker is set on it, and when it ends a successor job
 *   runs one more pass;
 * - the holder ended meanwhile: the key is free, so the request becomes a job of its own.
 */
import { isTerminalJob, parseAttemptRowId } from "../../models/capture-job.ts";
import type { CaptureJobRow, CaptureJobStatus } from "../../schema/capture-job.ts";
import { ulid } from "../../utils/ulid.ts";
import { isoAt } from "./clock.ts";
import { encodePayload, toDatabaseJob } from "./codec.ts";
import type { QueueJobInput, QueueRuntime } from "./types.ts";

/** Rounds a request makes while the holder of its key keeps ending under it. */
const MAX_ROUNDS = 5;

/** What a keyed job is made of; the payload is already encoded. */
interface KeyedJob {
  kind: CaptureJobRow["kind"];
  buildId: string | null;
  shardId: string | null;
  maxAttempts: number;
  payload: string | null;
  activeKey: string;
}

/** Enqueue a job that holds `activeKey`; resolves to the id of the job that now covers the request. */
export async function enqueueKeyed(
  rt: QueueRuntime,
  job: QueueJobInput & { activeKey: string },
): Promise<string> {
  return await insertKeyed(rt, {
    kind: job.kind,
    buildId: job.buildId ?? null,
    shardId: job.shard ?? null,
    maxAttempts: job.maxAttempts ?? rt.maxAttempts,
    payload: encodePayload(job),
    activeKey: job.activeKey,
  });
}

async function insertKeyed(rt: QueueRuntime, job: KeyedJob): Promise<string> {
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const id = ulid();
    // oxlint-disable-next-line no-await-in-loop -- each round depends on what the last one found
    const result = await rt.model.createKeyed({ id, ...job }, isoAt(rt));
    if ("created" in result) {
      rt.logger?.info({ jobId: id, kind: job.kind, buildId: job.buildId }, "job queued");
      rt.wake.notify();
      return id;
    }
    // oxlint-disable-next-line no-await-in-loop -- see above
    if (await covered(rt, result.holder)) {
      return result.holder.jobId;
    }
  }
  throw new Error(`could not enqueue a job for ${job.activeKey}: its holder kept ending`);
}

/** Whether the holder of the key will see the request; marks an unfinished holder for one more pass. */
async function covered(rt: QueueRuntime, holder: CaptureJobRow): Promise<boolean> {
  if (holder.status === "queued") {
    rt.logger?.debug(
      { jobId: holder.jobId, kind: holder.kind },
      "request coalesced into queued job",
    );
    return true;
  }
  const now = await rt.model.requestRerun(holder.jobId, isoAt(rt));
  const open = now !== null && !isTerminalJob(now);
  if (open) {
    rt.logger?.debug({ jobId: holder.jobId, kind: holder.kind }, "rerun requested on running job");
  }
  return open;
}

/**
 * End a job `done` or `failed`, freeing its key. If a request arrived while it ran, a successor
 * job takes the key at once, so the state change that came in during the pass still gets one. A
 * cancelled job asks for no successor: that is the end the user chose.
 *
 * With transactions the end and the handover are one commit (see `CaptureJobModel.endJob`), so
 * a crash cannot lose the request. Without them the job ends first and the successor is started in
 * a second step ({@link startSuccessor}); a crash between the two loses the request, and that gap
 * is the price of a database with no transactions or only sequential ones (`metadata.transactions`).
 *
 * The write carries the attempt number the caller ends the job for: `attempt`'s, else the one `row`
 * was read on. A job that went to a later attempt since (the caller's lease ran out) is that
 * attempt's to end, and one that ended another way (a cancel) keeps that end: nothing more happens
 * here in either case.
 *
 * `row` is the job row as read before the write; the key is gone from the row once it ends.
 * `attempt` is the attempt that ran the job: with transactions it ends in the same commit (a
 * rollback keeps its lease, so the job is redelivered); without them it ends after the job.
 */
export async function finishJob(
  rt: QueueRuntime,
  row: CaptureJobRow,
  status: Extract<CaptureJobStatus, "done" | "failed">,
  error: string | null = null,
  attempt?: { id: string; error?: string | null },
): Promise<void> {
  const held = attempt === undefined ? row.attempt : parseAttemptRowId(attempt.id)?.attempt;
  const ended = await rt.model.endJob(
    row.jobId,
    {
      status,
      error,
      held,
      ...(attempt === undefined ? {} : { attempt: { ...attempt, status } }),
    },
    isoAt(rt),
  );
  if (ended === null) {
    if (!(await finishInSteps(rt, row, { status, error, held, attempt }))) return;
  } else {
    if (!ended.applied) return;
    announceSuccessor(rt, ended.successor);
  }
  await notifyEnded(rt, row);
}

/**
 * {@link finishJob} without transactions: the job ends first, then its attempt, so a crash between
 * the two leaves an attempt whose lease runs out, never a running job with none. Whether the job
 * ended here; if it did, its successor is started.
 */
async function finishInSteps(
  rt: QueueRuntime,
  row: CaptureJobRow,
  end: {
    status: Extract<CaptureJobStatus, "done" | "failed">;
    error: string | null;
    held: number | undefined;
    attempt: { id: string; error?: string | null } | undefined;
  },
): Promise<boolean> {
  const { status, error, held, attempt } = end;
  const applied = await rt.model.finishJob(row.jobId, status, isoAt(rt), error, held);
  if (attempt !== undefined) {
    await rt.model.finishAttempt(attempt.id, status, isoAt(rt), attempt.error ?? null);
  }
  if (applied) await startSuccessor(rt, row);
  return applied;
}

/** A successor queued inside the end's transaction: say so and wake the poll. */
export function announceSuccessor(rt: QueueRuntime, successor: CaptureJobRow | null): void {
  if (successor === null) return;
  rt.logger?.info(
    { jobId: successor.jobId, kind: successor.kind, buildId: successor.buildId },
    "job queued",
  );
  rt.wake.notify();
}

/** Tell the host a job ended (`onEnded`); its failure is logged and goes no further. */
export async function notifyEnded(rt: QueueRuntime, row: CaptureJobRow): Promise<void> {
  if (rt.onEnded === undefined) {
    return;
  }
  try {
    await rt.onEnded(toDatabaseJob(row, row.attempt, rt.leaseMs));
  } catch (error) {
    rt.logger?.error({ err: error, jobId: row.jobId }, "ended-job hook failed");
  }
}

/**
 * After a job ended: if a request arrived while it ran, a successor takes its key at once (once, however many settlers reach it). For a
 * job that ended a way other than {@link finishJob} (the exhausted-job path), after its own write.
 */
export async function startSuccessor(rt: QueueRuntime, row: CaptureJobRow): Promise<void> {
  if (row.activeKey === null) {
    return;
  }
  // The marker can only be set while the job runs, and the write above ended that, so this read is final.
  const ended = await rt.model.get(row.jobId);
  if (!ended?.rerunRequestedAt) {
    return;
  }
  // Two settlers of the same ended job can both reach this point; only the one that clears the
  // marker starts the successor (the key alone cannot stop a second once the first has ended).
  if (!(await rt.model.takeRerun(row.jobId, ended.updatedAt))) {
    return;
  }
  await insertKeyed(rt, {
    kind: row.kind,
    buildId: row.buildId,
    shardId: row.shardId,
    maxAttempts: row.maxAttempts,
    payload: row.payload,
    activeKey: row.activeKey,
  });
}
