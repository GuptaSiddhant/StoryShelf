/** Rows of the database queue (`capture_jobs`): job rows, per-attempt claim rows, and their views. */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import type { Column, SQL, Table } from "drizzle-orm";
import type { DatabaseAdapter, TxStore } from "../adapters/database.ts";
import {
  attemptAllowedFrom,
  jobAllowedFrom,
  OPEN_JOB_STATUSES,
  TERMINAL_JOB_STATUSES,
} from "../lifecycle/job-lifecycle.ts";
import type {
  CaptureAttemptStatus,
  CaptureJobStatus,
  JobEndStatus,
} from "../lifecycle/job-lifecycle.ts";
import type { CaptureJobKind, CaptureJobRow } from "../schema/capture-job.ts";
import { ulid } from "../utils/ulid.ts";
import { col } from "./columns.ts";
import { listPages } from "./list-pages.ts";

/** Tables required by {@link CaptureJobModel}. */
export interface CaptureJobTables {
  captureJobs: Table;
}

/** A job to put on the queue. */
export interface NewCaptureJob {
  id: string;
  kind: CaptureJobKind;
  buildId?: string | null;
  shardId?: string | null;
  maxAttempts: number;
  /** JSON payload (request id, traceparent, kind-specific fields). */
  payload?: string | null;
  /** When the job may first be claimed; defaults to `now`. */
  visibleAt?: string;
  /** Single-flight key: at most one non-terminal job may hold it (a unique column). */
  activeKey?: string | null;
}

/** The claim an instance makes on a job: attempt `attempt`, held by `owner` until `leaseUntil`. */
export interface AttemptClaim {
  job: CaptureJobRow;
  attempt: number;
  owner: string;
  leaseUntil: string;
}

export { TERMINAL_JOB_STATUSES };

/** A status write the transition tables (or the write's own fence) refused: the row stands as it is. */
export interface RefusedMove {
  jobId: string;
  /** The attempt row, for a write on one; absent for the job row. */
  attemptId?: string;
  /** The status that was not written. */
  refused: string;
  /** The status the row has; null when the row is gone. */
  status: string | null;
  /** Set when a later attempt holds the job: the writer's own attempt, and the one that runs now. */
  superseded?: { attempt: number; by: number };
}

/** Inserts {@link CaptureJobModel.createKeyed} tries while the key keeps changing hands. */
const KEYED_INSERT_TRIES = 3;

/** Statuses of rows the poll may claim: a queued job, or a running attempt whose lease ran out. */
const CANDIDATE_STATUSES = ["queued", "running"];

/**
 * Data operations of the database queue. The atomic primitives are the unique-key insert of an
 * attempt row ({@link claim}), which fences concurrent claimers, and the unique `active_key` of a
 * single-flight job ({@link createKeyed}), which fences concurrent enqueues, on every supported
 * database. Every status write is a compare-and-set on the states the transition tables allow for
 * it (ADR 0046, `lifecycle/job-lifecycle.ts`), and a holder's write on the job also carries its
 * attempt number, so one whose lease went to a later attempt moves nothing (#1192). A refused write
 * is a normal outcome: the row stands, the method says so, and `onRefused` hears of it once. Writes
 * that move no status go by id alone.
 */
export class CaptureJobModel {
  readonly #db: DatabaseAdapter;
  readonly #table: Table;
  readonly #c: JobColumns;
  readonly #onRefused: ((move: RefusedMove) => void) | undefined;

  constructor(
    db: DatabaseAdapter,
    tables?: CaptureJobTables,
    onRefused?: (move: RefusedMove) => void,
  ) {
    this.#db = db;
    this.#onRefused = onRefused;
    this.#table = (tables ?? { captureJobs: db.tables.captureJobs }).captureJobs;
    this.#c = jobColumns(this.#table);
  }

  async get(id: string): Promise<CaptureJobRow | null> {
    return (await this.#db.get(this.#table, id)) as unknown as CaptureJobRow | null;
  }

  /** Insert a queued job row. */
  async create(input: NewCaptureJob, now: string): Promise<CaptureJobRow> {
    return (await this.#db.insert(this.#table, jobRow(input, now))) as unknown as CaptureJobRow;
  }

  /**
   * Insert a queued job that holds `activeKey`, or report the job that already holds it. The
   * database decides: a second insert for the same key hits the unique index, and the row that
   * holds it is read back (a failure with no holder behind it is a real one and is rethrown, as
   * in {@link claim}). The holder can end between the failed insert and the read; the key is then
   * free again, so the insert is tried again, a few times at most.
   */
  async createKeyed(
    input: NewCaptureJob & { activeKey: string },
    now: string,
  ): Promise<{ created: CaptureJobRow } | { holder: CaptureJobRow }> {
    let failure: unknown;
    for (let attempt = 0; attempt < KEYED_INSERT_TRIES; attempt += 1) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- each try depends on the last one's outcome
        return { created: await this.create(input, now) };
      } catch (error) {
        failure = error;
        // oxlint-disable-next-line no-await-in-loop -- read back what the failed insert collided with
        const holder = await this.holderOf(input.activeKey);
        if (holder !== null) {
          return { holder };
        }
      }
    }
    throw failure;
  }

  /** The non-terminal job row that holds `activeKey`, or null. */
  async holderOf(activeKey: string): Promise<CaptureJobRow | null> {
    const rows = (await this.#db.list(this.#table, {
      where: eq(this.#c.activeKey, activeKey),
      limit: 1,
    })) as unknown as CaptureJobRow[];
    return rows[0] ?? null;
  }

  /**
   * A request arrived for the key of the running job `jobId`: record that one more pass is owed.
   * One conditional write, applied only while the job is `running` or `exhausting`. Returns the row
   * as it stands, so the caller can tell whether the request is now covered (unfinished with the
   * marker set, or `queued`) or the job ended and the request must become a new job.
   */
  async requestRerun(jobId: string, now: string): Promise<CaptureJobRow | null> {
    return (await this.#db.updateWhere(
      this.#table,
      jobId,
      { rerunRequestedAt: now, updatedAt: now },
      // An `exhausting` job is still unfinished and its final settle hands over, like a running one.
      allOf(inArray(this.#c.status, ["running", "exhausting"]), isNull(this.#c.rerunRequestedAt)),
    )) as unknown as CaptureJobRow | null;
  }

  /**
   * Take the rerun request of the ended job `jobId`: one conditional write clears the marker, and
   * only the writer whose write cleared it gets `true`, so of several settlers reaching the same
   * ended job exactly one starts the successor. The writer is told apart by the unique `stamp` it
   * leaves in `updatedAt`; a refused write leaves the winner's stamp there. `after` is the
   * `updatedAt` the caller read, which the stamp must pass.
   */
  async takeRerun(jobId: string, after: string): Promise<boolean> {
    const stamp = uniqueStamp(after);
    const row = (await this.#db.updateWhere(
      this.#table,
      jobId,
      { rerunRequestedAt: null, updatedAt: stamp },
      isNotNull(this.#c.rerunRequestedAt),
    )) as unknown as CaptureJobRow | null;
    return row?.rerunRequestedAt === null && sameInstant(row.updatedAt, stamp);
  }

  /**
   * End the job `jobId` and hand its key over in one transaction, so a crash leaves either the job
   * still unfinished (its lease expires and it is redelivered) or its successor queued, never a job
   * that ended with a request owed and no successor. The terminal write comes first: it takes the
   * row, so a concurrent settler of the same job or a concurrent request for its key waits for this
   * commit and then sees the job ended with the marker already taken. If the marker is set and the
   * job `failed` or is `done`, it is cleared and a successor with the same key and payload is
   * inserted in the same transaction; a throw anywhere (the insert included) rolls the end back.
   *
   * The first write holds the row until the commit, so the status read after it is the one the end
   * is checked against: a move the transition table refuses leaves the job as it is (`applied` is
   * false). `onlyOpen` also leaves a job that already ended as it is (a `done` or a cancel keeps its
   * outcome), as {@link finishOpenJob} does; `held` is the attempt the writer ends it for (see
   * {@link finishJob}). Resolves to `null` when the database has no transactions, or only sequential
   * ones (`metadata.transactions`): the caller then ends the job and starts the successor in two
   * steps (a crash between them loses the request).
   */
  async endJob(
    jobId: string,
    end: {
      status: JobEndStatus;
      error?: string | null;
      onlyOpen?: boolean;
      held?: number | undefined;
      /**
       * The attempt that ran the job, ended in the same transaction: its lease goes with the end,
       * so a rollback leaves it running and the job is redelivered when the lease runs out.
       */
      attempt?: EndedAttempt;
    },
    now: string,
  ): Promise<JobEnd | null> {
    const from = end.onlyOpen === true ? OPEN_JOB_STATUSES : jobAllowedFrom(end.status);
    const move = { to: end.status, from, held: end.held, attempt: end.attempt };
    return await this.#settleIn(jobId, move, now, async (tx, before) => {
      if (before === null) return { applied: false, successor: null };
      return await endIn(tx, this.#table, { before, end }, now);
    });
  }

  /**
   * Settle a job and the attempt that ran it in one transaction: the attempt ends, and `apply`
   * writes the job's move, given the row the transaction holds (null when the move is refused: the
   * job's status or attempt number does not allow it). Null, with nothing written, on a database
   * with no transactions, or only sequential ones.
   */
  async #settleIn<R>(
    jobId: string,
    move: {
      to: string;
      from: readonly string[];
      held: number | undefined;
      attempt: EndedAttempt | undefined;
    },
    now: string,
    apply: (tx: TxStore, before: CaptureJobRow | null) => Promise<R>,
  ): Promise<R | null> {
    if (this.#db.transact === undefined || this.#db.metadata.transactions === "sequential") {
      return null;
    }
    const refusals: RefusedMove[] = [];
    const settled = await this.#db.transact<R>(async (tx) => {
      // An adapter may run this again after a rollback; only the run that commits is reported.
      refusals.length = 0;
      // A write first: it takes the row (and, on SQLite, the write lock, waiting for another process
      // as a plain statement does). A transaction that reads first and then writes holds a read
      // snapshot another process's commit makes stale, and SQLite refuses its upgrade at once.
      await tx.update(this.#table, jobId, { updatedAt: now });
      const kept = await settleAttemptIn(tx, this.#table, move.attempt, now);
      if (kept !== null) refusals.push({ jobId, ...kept });
      const before = (await tx.get(this.#table, jobId)) as unknown as CaptureJobRow | null;
      if (before === null) throw new Error("row not found");
      if (mayMove(before, move)) return await apply(tx, before);
      refusals.push(refusal({ jobId }, move.to, before, move.held));
      return await apply(tx, null);
    });
    for (const refused of refusals) this.#onRefused?.(refused);
    return settled;
  }

  /**
   * The one status write: a conditional update that applies only from the states in `from`, plus
   * the write's own `fence`. A `held` write is for the holder of that attempt: it applies only while
   * the job is still on it. Resolves to whether it applied. The adapter returns the row either way;
   * only our write leaves it at `to`, on the attempt the write sets or holds. Where `from` leaves
   * `to` itself out, a row someone else put there is told apart by our `updatedAt`.
   */
  async #move(
    id: string,
    move: {
      to: string;
      from: readonly string[];
      fence?: SQL;
      attempt?: number;
      held?: number | undefined;
    },
    values: Record<string, unknown> & { updatedAt: string },
  ): Promise<boolean> {
    const { to, from, attempt, held } = move;
    const fence = held === undefined ? move.fence : eq(this.#c.attempt, held);
    const patch = { ...values, status: to, ...(attempt === undefined ? {} : { attempt }) };
    const allowed = inArray(this.#c.status, [...from]);
    const left = attempt ?? held;
    const row = (await this.#db.updateWhere(
      this.#table,
      id,
      patch,
      fence === undefined ? allowed : allOf(allowed, fence),
    )) as unknown as CaptureJobRow | null;
    if (
      row?.status === to &&
      (left === undefined || row.attempt === left) &&
      (from.includes(to) || sameInstant(row.updatedAt, values.updatedAt))
    ) {
      return true;
    }
    this.#onRefused?.(refusal(rowRef(id), to, row, held ?? attempt));
    return false;
  }

  /**
   * The poll probe: the oldest row of `kinds` that may be claimed at `now`. One indexed range query
   * on `(kind, visible_at, status)`, limit 1; only candidates have a `visibleAt`, so an empty queue
   * reads no rows and a busy one reads one.
   */
  async nextCandidate(
    kinds: readonly CaptureJobKind[],
    now: string,
  ): Promise<CaptureJobRow | null> {
    const rows = (await this.#db.list(this.#table, {
      where: and(
        kindFilter(this.#c, kinds),
        lte(this.#c.visibleAt, now),
        inArray(this.#c.status, CANDIDATE_STATUSES),
      ),
      orderBy: asc(this.#c.visibleAt),
      limit: 1,
    })) as unknown as CaptureJobRow[];
    return rows[0] ?? null;
  }

  /**
   * Claim attempt `attempt` of a job by inserting its row `<jobId>:<attempt>`. Exactly one caller
   * succeeds on every database; the others hit the primary key, which this reports as `false`
   * (told apart from real failures by re-reading the row, as `CaptureShardModel.claimFinalize`).
   */
  async claim(input: AttemptClaim, now: string): Promise<boolean> {
    const id = attemptRowId(input.job.jobId, input.attempt);
    try {
      await this.#db.insert(this.#table, attemptRow(input, now));
      return true;
    } catch (error) {
      if ((await this.get(id)) === null) {
        throw error;
      }
      return false;
    }
  }

  /**
   * The claim won: the job row records the running attempt and leaves the poll's index range. False
   * when the job ended since it was read (cancelled, or finished by its holder), or when this claimer
   * stalled past its lease and a later attempt was recorded: do not run it.
   */
  async markRunning(jobId: string, attempt: number, now: string): Promise<boolean> {
    // The attempt about to run reads the current state, so it covers any rerun asked for before it.
    return await this.#move(
      jobId,
      {
        to: "running",
        from: jobAllowedFrom("running"),
        fence: lt(this.#c.attempt, attempt),
        attempt,
      },
      { visibleAt: null, rerunRequestedAt: null, startedAt: now, updatedAt: now },
    );
  }

  /** Push an attempt's lease out. Returns the row (null if gone) so the caller sees cancel or expiry. */
  async renew(attemptId: string, leaseUntil: string, now: string): Promise<CaptureJobRow | null> {
    const row = await this.#db.update(this.#table, attemptId, {
      visibleAt: leaseUntil,
      updatedAt: now,
    });
    return renewedRow(row);
  }

  /** The attempt row `attemptId` if it is running with a lease that passed by `now`, else null. */
  async expiredAttempt(attemptId: string, now: string): Promise<CaptureJobRow | null> {
    const rows = (await this.#db.list(this.#table, {
      where: and(
        eq(this.#c.id, attemptId),
        eq(this.#c.status, "running"),
        lte(this.#c.visibleAt, now),
      ),
      limit: 1,
    })) as unknown as CaptureJobRow[];
    return rows[0] ?? null;
  }

  /** Move a row's visibility time (and nothing else). */
  async defer(id: string, visibleAt: string, now: string): Promise<void> {
    await this.#db.update(this.#table, id, { visibleAt, updatedAt: now });
  }

  /** Take a row out of the poll's index range without changing its status. */
  async clearVisibility(id: string, now: string): Promise<void> {
    await this.#db.update(this.#table, id, { visibleAt: null, updatedAt: now });
  }

  /**
   * End an attempt row: `done`, `failed` (with its error) or `expired` (taken over). False when it
   * already ended in a way this end may not replace.
   */
  async finishAttempt(
    attemptId: string,
    status: Exclude<CaptureAttemptStatus, "running">,
    now: string,
    error: string | null = null,
  ): Promise<boolean> {
    return await this.#move(
      attemptId,
      { to: status, from: attemptAllowedFrom(status) },
      { visibleAt: null, error, finishedAt: now, updatedAt: now },
    );
  }

  /**
   * The last attempt lost its lease: the job row records that the exhausted-job hook runs as
   * `attempt` (numbered after the allowed attempts, so it also counts the runs) and leaves the
   * poll's range; the hook run's own attempt row carries the lease. Conditional on the job being
   * unfinished (a `done` that landed first is never overwritten) and on no later run having been
   * recorded: false when it did not apply.
   */
  async markExhausting(
    jobId: string,
    attempt: number,
    error: string,
    now: string,
  ): Promise<boolean> {
    return await this.#move(
      jobId,
      // A superseded run (a lower number) writes nothing.
      {
        to: "exhausting",
        from: jobAllowedFrom("exhausting"),
        fence: lt(this.#c.attempt, attempt),
        attempt,
      },
      { visibleAt: null, error, updatedAt: now },
    );
  }

  /** End a job row for good unless it already ended (a `done` or a cancel keeps its outcome). */
  async finishOpenJob(
    jobId: string,
    status: JobEndStatus,
    now: string,
    error: string | null = null,
    held?: number,
  ): Promise<boolean> {
    // Ending the job frees its `activeKey` in the same write; until then (while `exhausting`
    // included) the key stays held, so no second job for it can start.
    return await this.#move(
      jobId,
      { to: status, from: OPEN_JOB_STATUSES, held },
      endValues(error, now),
    );
  }

  /**
   * End a job row for good; false when it already ended another way, or when `held` is given and the
   * job is no longer on that attempt: a holder's end applies only while it holds the job. A cancel
   * is asked for by someone who holds nothing, so it gives none. The same statement frees its
   * `activeKey`, so a later request for the key creates a new job; there is no moment where the job
   * is over but still holds the key.
   */
  async finishJob(
    jobId: string,
    status: JobEndStatus,
    now: string,
    error: string | null = null,
    held?: number,
  ): Promise<boolean> {
    return await this.#move(
      jobId,
      { to: status, from: jobAllowedFrom(status), held },
      endValues(error, now),
    );
  }

  /**
   * Put a job back on the queue, claimable from `visibleAt`, remembering why the attempt failed.
   * False when it ended, is being exhausted or went to a later attempt than `held` meanwhile: it is
   * not queued again.
   */
  async requeue(
    jobId: string,
    visibleAt: string,
    error: string | null,
    now: string,
    held?: number,
  ): Promise<boolean> {
    return await this.#move(
      jobId,
      { to: "queued", from: jobAllowedFrom("queued"), held },
      { visibleAt, error, updatedAt: now },
    );
  }

  /**
   * The attempt `attemptId` of a job failed and another one follows: the attempt ends and the job is
   * queued again ({@link requeue}). One transaction where the database has one. Without, the job row
   * is written first, as {@link handBack} does: a crash between the two then leaves an attempt whose
   * lease runs out, never a running job with no attempt left to expire.
   */
  async retryAttempt(
    attemptId: string,
    retry: { jobId: string; held: number; visibleAt: string; error: string | null },
    now: string,
  ): Promise<boolean> {
    const { jobId, held, visibleAt, error } = retry;
    const from = jobAllowedFrom("queued");
    const attempt: EndedAttempt = { id: attemptId, status: "failed", error };
    const values = { status: "queued", visibleAt, error, updatedAt: now };
    const applied = await this.#settleIn(
      jobId,
      { to: "queued", from, held, attempt },
      now,
      async (tx, before) => {
        if (before !== null) await tx.update(this.#table, jobId, values);
        return before !== null;
      },
    );
    if (applied !== null) return applied;
    const queued = await this.requeue(jobId, visibleAt, error, now, held);
    await this.finishAttempt(attemptId, "failed", now, error);
    return queued;
  }

  /**
   * Give attempt `attempt` of a job back unrun: the job row is queued again, claimable from
   * `visibleAt`, with the attempt count it had before the claim, and the attempt row is removed so
   * the next claim can use its number. Nothing happens unless that attempt is the job's running one
   * (a lease already lost to another instance is left alone): the check and the job-row write are
   * one conditional write, so a peer that claims the next attempt in between keeps its running row
   * (#912). The job row is written first, so a crash between the two writes leaves an attempt whose
   * lease runs out like any other. The next claim reuses the number, which is what fences a holder's
   * writes, so only a holder whose handler has stopped may hand back (`consumer/run-job.ts`).
   */
  async handBack(jobId: string, attempt: number, visibleAt: string, now: string): Promise<boolean> {
    const applied = await this.#move(
      jobId,
      {
        to: "queued",
        // Only the running attempt: a job queued by someone else has nothing to hand back.
        from: jobAllowedFrom("queued").filter((from) => from !== "queued"),
        held: attempt,
        attempt: attempt - 1,
      },
      { visibleAt, startedAt: null, updatedAt: now },
    );
    if (!applied) return false;
    await this.#db.remove(this.#table, attemptRowId(jobId, attempt));
    return true;
  }

  /** Flag a row as cancel-requested; the flag is never cleared. */
  async flagCancel(id: string, now: string): Promise<void> {
    await this.#db.update(this.#table, id, { cancelRequestedAt: now, updatedAt: now });
  }

  /** Job rows of a build (its own job and its shard jobs), oldest first. */
  async listForBuild(buildId: string): Promise<CaptureJobRow[]> {
    const rows = (await this.#db.list(this.#table, {
      where: and(eq(this.#c.buildId, buildId), jobEntries(this.#c)),
    })) as unknown as CaptureJobRow[];
    return rows.toSorted(byCreation);
  }

  /** Whether the build has an unfinished job of `kind` (queued, running or exhausting). */
  async hasOpenJob(buildId: string, kind: CaptureJobKind): Promise<boolean> {
    return (await this.listForBuild(buildId)).some((row) => row.kind === kind && isOpenJob(row));
  }

  /** The build's own (non-shard) job of `kinds` most recently queued, or null. */
  async latestForBuild(
    buildId: string,
    kinds: readonly CaptureJobKind[],
  ): Promise<CaptureJobRow | null> {
    const own = (await this.listForBuild(buildId)).filter(
      (row) => row.shardId === null && kinds.includes(row.kind),
    );
    return own.at(-1) ?? null;
  }

  /** Attempt rows of a job, by attempt number. */
  async attempts(jobId: string): Promise<CaptureJobRow[]> {
    const rows = (await this.#db.list(this.#table, {
      where: and(eq(this.#c.jobId, jobId), eq(this.#c.entry, "attempt")),
    })) as unknown as CaptureJobRow[];
    return rows.toSorted((a, b) => a.attempt - b.attempt);
  }

  /** Job rows of `kinds` that are unfinished (queued, running or exhausting), oldest first. */
  async listActive(kinds: readonly CaptureJobKind[]): Promise<CaptureJobRow[]> {
    const rows = (await this.#db.list(this.#table, {
      where: and(
        jobEntries(this.#c),
        kindFilter(this.#c, kinds),
        inArray(this.#c.status, [...OPEN_JOB_STATUSES]),
      ),
    })) as unknown as CaptureJobRow[];
    return rows.toSorted(byCreation);
  }

  /** The newest job rows of `kinds`, newest first. */
  async listRecent(kinds: readonly CaptureJobKind[], limit: number): Promise<CaptureJobRow[]> {
    const rows = (await this.#db.list(this.#table, {
      where: and(jobEntries(this.#c), kindFilter(this.#c, kinds)),
      orderBy: desc(this.#c.createdAt),
      limit,
    })) as unknown as CaptureJobRow[];
    return rows.toSorted((a, b) => byCreation(b, a));
  }

  /** Job rows of `kind` by status, counted (one indexed count per status; `kind` leads `capture_jobs_poll_idx`). */
  async countByStatus(
    kind: CaptureJobKind,
    statuses: readonly CaptureJobStatus[],
  ): Promise<number> {
    return await this.#db.count(
      this.#table,
      and(jobEntries(this.#c), eq(this.#c.kind, kind), inArray(this.#c.status, [...statuses])),
    );
  }

  /** When the oldest queued job of `kind` became claimable, or null when none is queued (index range, one row). */
  async oldestQueuedVisibleAt(kind: CaptureJobKind): Promise<string | null> {
    const rows = (await this.#db.list(this.#table, {
      where: and(jobEntries(this.#c), eq(this.#c.kind, kind), eq(this.#c.status, "queued")),
      orderBy: asc(this.#c.visibleAt),
      limit: 1,
    })) as unknown as CaptureJobRow[];
    return rows[0]?.visibleAt ?? null;
  }

  /** Attempt rows of `kinds` whose lease expired since `since` (by when they expired, whatever the attempt's age: a run may last up to `maxJobSeconds`). */
  async countExpiredAttempts(kinds: readonly CaptureJobKind[], since: string): Promise<number> {
    return await this.#db.count(
      this.#table,
      allOf(
        eq(this.#c.entry, "attempt"),
        kindFilter(this.#c, kinds),
        eq(this.#c.status, "expired"),
        gte(this.#c.finishedAt, since),
      ),
    );
  }

  /** Where clause of {@link countExhausted} and {@link listExhausted}: failed jobs that used every attempt. */
  #exhausted(kinds: readonly CaptureJobKind[], since: string): SQL {
    return allOf(
      jobEntries(this.#c),
      kindFilter(this.#c, kinds),
      eq(this.#c.status, "failed"),
      gte(this.#c.finishedAt, since),
      gte(this.#c.attempt, this.#c.maxAttempts),
    );
  }

  /** Jobs of `kinds` that failed after using every attempt since `since`. */
  async countExhausted(kinds: readonly CaptureJobKind[], since: string): Promise<number> {
    return await this.#db.count(this.#table, this.#exhausted(kinds, since));
  }

  /** One page of {@link countExhausted}'s jobs, newest failure first. */
  async listExhausted(
    kinds: readonly CaptureJobKind[],
    since: string,
    page: { limit: number; offset: number },
  ): Promise<CaptureJobRow[]> {
    return (await this.#db.list(this.#table, {
      where: this.#exhausted(kinds, since),
      orderBy: desc(this.#c.finishedAt),
      ...page,
    })) as unknown as CaptureJobRow[];
  }

  /**
   * Retention: delete finished jobs created before `before`, with their attempt rows. Returns the
   * number of jobs removed. Running and queued jobs are never touched.
   */
  async purgeFinished(before: string): Promise<number> {
    // Ids only, a page at a time: a job row carries its whole payload (#1636).
    const pages = listPages<{ id: string }>(this.#db, this.#table, {
      where: and(
        jobEntries(this.#c),
        lt(this.#c.createdAt, before),
        inArray(this.#c.status, [...TERMINAL_JOB_STATUSES]),
      ),
      columns: [],
    });
    let removed = 0;
    for await (const page of pages) {
      await Promise.all(
        page.map(async (row) => {
          await this.#removeJob(row.id);
        }),
      );
      removed += page.length;
    }
    return removed;
  }

  /**
   * A build was removed: delete every `capture_jobs` row that points at it (job and attempt rows,
   * whatever their status). There is no foreign key, so retention does this by hand. Returns the
   * number of rows removed.
   */
  async removeForBuild(buildId: string): Promise<number> {
    const pages = listPages<{ id: string }>(this.#db, this.#table, {
      where: eq(this.#c.buildId, buildId),
      columns: [],
    });
    let removed = 0;
    for await (const page of pages) {
      await Promise.all(
        page.map(async (row) => {
          await this.#db.remove(this.#table, row.id);
        }),
      );
      removed += page.length;
    }
    return removed;
  }

  async #removeJob(jobId: string): Promise<void> {
    const attempts = await this.attempts(jobId);
    await Promise.all(
      attempts.map(async (row) => {
        await this.#db.remove(this.#table, row.id);
      }),
    );
    await this.#db.remove(this.#table, jobId);
  }
}

/** Primary key of attempt `attempt` of a job. */
export function attemptRowId(jobId: string, attempt: number): string {
  return `${jobId}:${String(attempt)}`;
}

/** Split an attempt row id back into its job id and number; null when it is not one. */
export function parseAttemptRowId(id: string): { jobId: string; attempt: number } | null {
  const cut = id.lastIndexOf(":");
  const attempt = Number(id.slice(cut + 1));
  if (cut <= 0 || !Number.isInteger(attempt) || attempt < 1) {
    return null;
  }
  return { jobId: id.slice(0, cut), attempt };
}

/** Whether a job row has ended. */
export function isTerminalJob(row: CaptureJobRow): boolean {
  return (TERMINAL_JOB_STATUSES as readonly string[]).includes(row.status);
}

function isOpenJob(row: CaptureJobRow): boolean {
  return (OPEN_JOB_STATUSES as readonly string[]).includes(row.status);
}

/** What a refused write on row `id` reports: its job, and the attempt when it is an attempt row. */
function rowRef(id: string): Pick<RefusedMove, "jobId" | "attemptId"> {
  const attempt = parseAttemptRowId(id);
  return attempt === null ? { jobId: id } : { jobId: attempt.jobId, attemptId: id };
}

/** Column handles the queries filter and order on. */
interface JobColumns {
  id: Column;
  entry: Column;
  jobId: Column;
  kind: Column;
  buildId: Column;
  activeKey: Column;
  rerunRequestedAt: Column;
  status: Column;
  attempt: Column;
  visibleAt: Column;
  createdAt: Column;
  finishedAt: Column;
  maxAttempts: Column;
}

function jobColumns(table: Table): JobColumns {
  return {
    id: col(table, "id"),
    entry: col(table, "entry"),
    jobId: col(table, "jobId"),
    kind: col(table, "kind"),
    buildId: col(table, "buildId"),
    activeKey: col(table, "activeKey"),
    rerunRequestedAt: col(table, "rerunRequestedAt"),
    status: col(table, "status"),
    attempt: col(table, "attempt"),
    visibleAt: col(table, "visibleAt"),
    createdAt: col(table, "createdAt"),
    finishedAt: col(table, "finishedAt"),
    maxAttempts: col(table, "maxAttempts"),
  };
}

/** `and(...)` of conditions that are all present (drizzle types its result as possibly undefined). */
/** The last stamp handed out; only ever moves forward. */
let lastStamp = 0;

/** An ISO timestamp no other call in this process returns twice, and later than `after`. */
function uniqueStamp(after: string): string {
  const seen = Date.parse(after);
  lastStamp = Math.max(Date.now(), lastStamp + 1, Number.isNaN(seen) ? 0 : seen + 1);
  return new Date(lastStamp).toISOString();
}

const TIMESTAMP_TEXT =
  /^(?<day>\d{4}-\d\d-\d\d)[T ](?<time>\d\d:\d\d:\d\d(?:\.\d+)?)(?<zone>Z|[+-]\d\d(?::?\d\d)?)?$/u;

/** Whether two timestamp texts (ISO, or a driver's `YYYY-MM-DD HH:MM:SS.mmm+00`) are one instant. */
function sameInstant(left: string, right: string): boolean {
  const instants = [left, right].map((text) => {
    const found = TIMESTAMP_TEXT.exec(text)?.groups;
    if (!found) return Number.NaN;
    const zone = found["zone"] ?? "Z";
    const offset = /^[+-]\d\d$/u.test(zone) ? `${zone}:00` : zone;
    return Date.parse(`${found["day"]}T${found["time"]}${offset}`);
  });
  return !Number.isNaN(instants[0]) && instants[0] === instants[1];
}

function allOf(first: SQL, ...rest: SQL[]): SQL {
  return and(first, ...rest) ?? first;
}

function kindFilter(c: JobColumns, kinds: readonly CaptureJobKind[]): SQL {
  return kinds.length === 1 ? eq(c.kind, kinds[0]) : inArray(c.kind, [...kinds]);
}

function jobEntries(c: JobColumns): SQL {
  return eq(c.entry, "job");
}

function byCreation(a: CaptureJobRow, b: CaptureJobRow): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

function jobRow(input: NewCaptureJob, now: string): CaptureJobRow {
  return {
    ...blankRow(now),
    id: input.id,
    entry: "job",
    jobId: input.id,
    kind: input.kind,
    buildId: input.buildId ?? null,
    shardId: input.shardId ?? null,
    maxAttempts: input.maxAttempts,
    status: "queued",
    visibleAt: input.visibleAt ?? now,
    payload: input.payload ?? null,
    activeKey: input.activeKey ?? null,
  };
}

function attemptRow(input: AttemptClaim, now: string): CaptureJobRow {
  const { job } = input;
  return {
    ...blankRow(now),
    id: attemptRowId(job.jobId, input.attempt),
    entry: "attempt",
    jobId: job.jobId,
    kind: job.kind,
    buildId: job.buildId,
    shardId: job.shardId,
    attempt: input.attempt,
    maxAttempts: job.maxAttempts,
    status: "running",
    visibleAt: input.leaseUntil,
    owner: input.owner,
    cancelRequestedAt: job.cancelRequestedAt,
    startedAt: now,
  };
}

type BlankRow = Omit<CaptureJobRow, "id" | "entry" | "jobId" | "kind" | "status" | "maxAttempts">;

function blankRow(now: string): BlankRow {
  return {
    buildId: null,
    shardId: null,
    attempt: 0,
    visibleAt: null,
    owner: null,
    payload: null,
    cancelRequestedAt: null,
    activeKey: null,
    rerunRequestedAt: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** What {@link CaptureJobModel.endJob} did: whether it wrote the end, and the successor it queued. */
export interface JobEnd {
  applied: boolean;
  successor: CaptureJobRow | null;
}

/** The attempt that ran a job, and how it ended. */
interface EndedAttempt {
  id: string;
  status: "done" | "failed";
  error?: string | null;
}

/** Whether the row a transaction holds may move that way, by a holder of attempt `held` if given. */
function mayMove(
  row: CaptureJobRow,
  move: { from: readonly string[]; held: number | undefined },
): boolean {
  return (move.held === undefined || row.attempt === move.held) && move.from.includes(row.status);
}

/** A refused write of `to`, naming both attempts when a later one than the writer's holds the job. */
function refusal(
  ref: Pick<RefusedMove, "jobId" | "attemptId">,
  to: string,
  row: CaptureJobRow | null,
  attempt: number | undefined,
): RefusedMove {
  const move = { ...ref, refused: to, status: row?.status ?? null };
  return row !== null && attempt !== undefined && row.attempt > attempt
    ? { ...move, superseded: { attempt, by: row.attempt } }
    : move;
}

/** End the job the transaction holds, and queue its successor when one is owed. */
async function endIn(
  tx: TxStore,
  table: Table,
  held: { before: CaptureJobRow; end: { status: JobEndStatus; error?: string | null } },
  now: string,
): Promise<JobEnd> {
  const { before, end } = held;
  const values = { status: end.status, ...endValues(end.error ?? null, now) };
  await tx.update(table, before.jobId, values);
  return { applied: true, successor: await handOver(tx, table, before, end.status, now) };
}

/** What ends a job besides its status: its key is freed, and an earlier error stays without a new one. */
function endValues(
  error: string | null,
  now: string,
): Record<string, unknown> & { updatedAt: string } {
  const patch = { visibleAt: null, activeKey: null, finishedAt: now, updatedAt: now };
  return error === null ? patch : { ...patch, error };
}

/**
 * Ends the attempt that ran the job inside the end's transaction (a no-op without one). The first
 * write holds the row and returns it, so the move is checked against the status it has until the
 * commit, as the job's own is. Resolves to the move it refused, or null.
 */
async function settleAttemptIn(
  tx: TxStore,
  table: Table,
  attempt: EndedAttempt | undefined,
  now: string,
): Promise<Omit<RefusedMove, "jobId"> | null> {
  if (attempt === undefined) return null;
  const { id, status } = attempt;
  const held = renewedRow(await tx.update(table, id, { updatedAt: now }));
  if (held === null || !(attemptAllowedFrom(status) as readonly string[]).includes(held.status)) {
    return { attemptId: id, refused: status, status: held?.status ?? null };
  }
  await tx.update(table, id, {
    status,
    visibleAt: null,
    error: attempt.error ?? null,
    finishedAt: now,
    updatedAt: now,
  });
  return null;
}

/**
 * Inside the transaction that ended `jobId`: if a request is owed (the marker is set) and the job
 * did not end `cancelled`, take the marker and queue the successor for the key the job just freed.
 */
async function handOver(
  tx: TxStore,
  table: Table,
  before: CaptureJobRow,
  status: string,
  now: string,
): Promise<CaptureJobRow | null> {
  // `before` is the row as it was when the end was written; the key is gone from the row since.
  const key = before.activeKey;
  if (status === "cancelled" || key === null) return null;
  // Read after the end: a request that set the marker first is seen, and none can set it later.
  const ended = (await tx.get(table, before.jobId)) as unknown as CaptureJobRow | null;
  if (!ended?.rerunRequestedAt) return null;
  await tx.update(table, before.jobId, { rerunRequestedAt: null });
  return (await tx.insert(
    table,
    jobRow(
      {
        id: ulid(),
        kind: before.kind,
        buildId: before.buildId,
        shardId: before.shardId,
        maxAttempts: before.maxAttempts,
        payload: before.payload,
        activeKey: key,
      },
      now,
    ),
  )) as unknown as CaptureJobRow;
}

/** SQLite's `update` resolves undefined for a row that is gone (Postgres and MySQL throw). */
function renewedRow(row: object | undefined): CaptureJobRow | null {
  return (row ?? null) as CaptureJobRow | null;
}
