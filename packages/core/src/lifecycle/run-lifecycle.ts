/**
 * The run lifecycle (ADR 0046): every move a writer of `capture_attempts`, a build's run history,
 * makes, as data. `CaptureAttemptModel` writes a status only from the states this table allows for
 * it. These are not the attempt rows of the job queue (`job-lifecycle.ts`). A status this release
 * does not know (ADR 0053) is in no list, so a write on such a row is refused and leaves it alone.
 */
import type { JobStatus } from "../adapters/capture-queue.ts";

/** All statuses a run row can carry. */
export const RUN_STATUSES = [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
] as const satisfies readonly JobStatus[];

/** Statuses of a run that has not ended. */
export const OPEN_RUN_STATUSES: readonly JobStatus[] = ["queued", "running"];

/** The moves, `from → to[]`. A row is created `queued` and nothing moves it back there. */
const RUN_MOVES: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  // The run starts; a duplicate sha completes it unrun; a crash hook fails it; a cancel, a newer
  // run or a superseding build cancels it.
  queued: ["running", "completed", "failed", "cancelled"],
  running: ["completed", "failed", "cancelled"],
  // A run that completed and then failed to report is failed. `closeOthers` lists the open rows
  // before it writes, so its cancel can land after the run ended.
  completed: ["failed", "cancelled"],
  // A crash hook can fail the row of a worker that is still alive: that worker then starts or
  // completes it. The late cancel of `closeOthers` applies here too.
  failed: ["running", "completed", "cancelled"],
  // A cancel is final (ADR 0006).
  cancelled: [],
};

/**
 * Whether a write may move a run from `from` to `to`. Writing the status a row already has is
 * allowed: two writers may end a run the same way.
 */
export function canMoveRun(from: JobStatus, to: JobStatus): boolean {
  if (to === "queued") return false;
  return from === to || RUN_MOVES[from].includes(to);
}

/** The states a run may be in for a write of `to` to apply (the compare-and-set's `IN` list). */
export function runAllowedFrom(to: JobStatus): readonly JobStatus[] {
  return RUN_STATUSES.filter((from) => canMoveRun(from, to));
}
