/**
 * The lifecycles of the database queue (ADR 0046, decision 4): every move a writer makes on a job
 * row and on an attempt row of `capture_jobs`, as data. `CaptureJobModel` writes a status only from
 * the states these tables allow for it, next to the lease and attempt fences the write already has.
 * A status this release does not know (ADR 0053: a newer one wrote it) is in no list, so a write on
 * such a row is refused and leaves it alone.
 */

/** All statuses a job row can carry. */
export const JOB_STATUSES = [
  "queued",
  "running",
  "exhausting",
  "done",
  "failed",
  "cancelled",
] as const;

/** Lifecycle of a job row. */
export type CaptureJobStatus = (typeof JOB_STATUSES)[number];

/** All statuses an attempt row can carry. */
export const ATTEMPT_STATUSES = ["running", "done", "failed", "expired"] as const;

/** Lifecycle of an attempt row; `expired` is a lease another instance took over. */
export type CaptureAttemptStatus = (typeof ATTEMPT_STATUSES)[number];

/** The ordinary moves of a job, `from → to[]`. */
const JOB_MOVES: Readonly<Record<CaptureJobStatus, readonly CaptureJobStatus[]>> = {
  // A claim runs it; a cancel ends it. The rest settles a job whose claimer died before marking it
  // running (its last attempt expired: the hook runs, or the job ends), and the late ack of a holder
  // whose job was requeued meanwhile.
  queued: ["running", "exhausting", "done", "failed", "cancelled"],
  // A retry or a hand-back queues it again; an expired last attempt exhausts it; ack, final nack
  // and cancel end it.
  running: ["queued", "exhausting", "done", "failed", "cancelled"],
  // The hook run settles it; a late ack of the last attempt still wins.
  exhausting: ["done", "failed", "cancelled"],
  done: [],
  failed: [],
  cancelled: [],
};

/** The named exits of a job: moves that leave a terminal state, each tied to one operation. */
export const JOB_EXITS = {
  /** `ack` of a holder whose job was failed meanwhile (its lease ran out): the work did finish. */
  lateAck: [["failed", "done"]],
} as const satisfies Record<string, readonly (readonly [CaptureJobStatus, CaptureJobStatus])[]>;

/** The moves of an attempt, `from → to[]`. A row is created `running` and never moved back to it. */
const ATTEMPT_MOVES: Readonly<Record<CaptureAttemptStatus, readonly CaptureAttemptStatus[]>> = {
  // Its holder acks or nacks it; the instance that takes its expired lease over retires it.
  running: ["done", "failed", "expired"],
  done: [],
  failed: [],
  expired: [],
};

/** The named exits of an attempt. */
export const ATTEMPT_EXITS = {
  /** `ack` of a holder whose attempt was taken over: the attempt records that it finished. */
  lateAck: [["expired", "done"]],
} as const satisfies Record<
  string,
  readonly (readonly [CaptureAttemptStatus, CaptureAttemptStatus])[]
>;

/** Whether `from → to` is one of the moves of `exits`. */
function leavesBy(
  exits: Record<string, readonly (readonly [string, string])[]>,
  from: string,
  to: string,
): boolean {
  return Object.values(exits).some((moves) => moves.some(([a, b]) => a === from && b === to));
}

/**
 * Whether a write may move a job from `from` to `to`. Writing the status a row already has is
 * idempotent and allowed: a redelivery takes a `running` job to its next attempt, a later hook run
 * keeps it `exhausting`, and two instances may end it the same way.
 */
export function canMoveJob(from: CaptureJobStatus, to: CaptureJobStatus): boolean {
  return from === to || JOB_MOVES[from].includes(to) || leavesBy(JOB_EXITS, from, to);
}

/** The states a job may be in for a write of `to` to apply (the compare-and-set's `IN` list). */
export function jobAllowedFrom(to: CaptureJobStatus): readonly CaptureJobStatus[] {
  return JOB_STATUSES.filter((from) => canMoveJob(from, to));
}

/** Whether a write may move an attempt from `from` to `to`; ending it the same way twice may. */
export function canMoveAttempt(from: CaptureAttemptStatus, to: CaptureAttemptStatus): boolean {
  if (to === "running") return false;
  return from === to || ATTEMPT_MOVES[from].includes(to) || leavesBy(ATTEMPT_EXITS, from, to);
}

/** The states an attempt may be in for a write of `to` to apply. */
export function attemptAllowedFrom(to: CaptureAttemptStatus): readonly CaptureAttemptStatus[] {
  return ATTEMPT_STATUSES.filter((from) => canMoveAttempt(from, to));
}

/** Job statuses that end a job: nothing claims it again, and only a named exit leaves them. */
export const TERMINAL_JOB_STATUSES: readonly CaptureJobStatus[] = JOB_STATUSES.filter(
  (status) => JOB_MOVES[status].length === 0,
);

/** Statuses of a job that has not ended: queued, running, or running its exhausted-job hook. */
export const OPEN_JOB_STATUSES: readonly CaptureJobStatus[] = JOB_STATUSES.filter(
  (status) => !TERMINAL_JOB_STATUSES.includes(status),
);

/** A status that ends a job. */
export type JobEndStatus = Exclude<CaptureJobStatus, "queued" | "running" | "exhausting">;
