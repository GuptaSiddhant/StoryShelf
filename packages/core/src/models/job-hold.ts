/**
 * What a job handler holds while it works (#1192): attempt `attempt` of job `jobId`. A handler whose
 * lease ran out keeps going until it notices, and another instance runs the job meanwhile, so each
 * write a handler makes carries {@link JobHold.isMine} in the same statement and is refused once the
 * job moved on. What no database condition can cover (an insert, a delete, a call to another
 * service) is preceded by {@link JobHold.check}; the time between that read and the act stays open.
 */
import { sql, type SQL } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { Logger } from "../logger.ts";
import type { CaptureJobRow } from "../schema/capture-job.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import { CaptureJobModel, parseAttemptRowId } from "./capture-job.ts";
import { col } from "./columns.ts";
import { JobHoldLostError } from "./job-hold-lost.ts";

/** One attempt's hold on its job. */
export class JobHold {
  readonly jobId: string;
  readonly attempt: number;
  readonly #db: DatabaseAdapter;
  readonly #logger: Logger | undefined;
  readonly #checked = new Map<string, Promise<void>>();
  #reported = false;

  constructor(db: DatabaseAdapter, of: { jobId: string; attempt: number }, logger?: Logger) {
    this.#db = db;
    this.#logger = logger;
    this.jobId = of.jobId;
    this.attempt = of.attempt;
  }

  /** A condition for a write: the job still runs as this attempt (or as this exhausted-hook run). */
  isMine(): SQL {
    const jobs = this.#db.tables.captureJobs;
    const [id, attempt, status] = [col(jobs, "id"), col(jobs, "attempt"), col(jobs, "status")];
    return sql`exists (select 1 from ${jobs} where ${id} = ${this.jobId} and ${attempt} = ${this.attempt} and ${status} in ('running', 'exhausting'))`;
  }

  /**
   * Whether the hold is lost, by one read of the job row; the first time it is, one log line says
   * so. A read that fails answers false: the conditions in the writes are what decide.
   */
  async lost(): Promise<boolean> {
    let row: CaptureJobRow | null;
    try {
      row = await new CaptureJobModel(this.#db).get(this.jobId);
    } catch (error) {
      this.#logger?.warn(
        { err: error, jobId: this.jobId },
        "could not read whether the job is held",
      );
      return false;
    }
    const open = row?.status === "running" || row?.status === "exhausting";
    if (open && row?.attempt === this.attempt) return false;
    this.#report(row);
    return true;
  }

  /** Throw a {@link JobHoldLostError} when the hold is lost. */
  async check(): Promise<void> {
    if (await this.lost()) throw new JobHoldLostError();
  }

  /** {@link check}, with one read for all the calls that name the same `key`. */
  async checkOnce(key: string): Promise<void> {
    const checked = this.#checked.get(key) ?? this.check();
    this.#checked.set(key, checked);
    await checked;
  }

  #report(row: CaptureJobRow | null): void {
    if (this.#reported) return;
    this.#reported = true;
    const fields = { jobId: this.jobId, attempt: this.attempt, status: row?.status ?? null };
    if (row !== null && row.attempt > this.attempt) {
      this.#logger?.info(
        { ...fields, by: row.attempt },
        "handler stopped: a later attempt holds the job",
      );
    } else {
      this.#logger?.info(fields, "handler stopped: its job has ended");
    }
  }
}

/** The hold of a polled job, from its receipt; undefined for a job of another kind of queue. */
export function jobHoldOf(
  db: DatabaseAdapter,
  job: { receipt?: string | undefined },
  logger?: Logger,
): JobHold | undefined {
  const held = job.receipt === undefined ? null : parseAttemptRowId(job.receipt);
  return held === null ? undefined : new JobHold(db, held, logger);
}

/**
 * For a run that failed with `error`: throw when it may record nothing, because it was told to stop
 * or because its job went to a later attempt. Returns when the failure is this run's to record.
 */
export async function rethrowIfAbandoned(error: unknown, hold: JobHold | undefined): Promise<void> {
  if (error instanceof JobAbortedError) throw error;
  await hold?.check();
}
