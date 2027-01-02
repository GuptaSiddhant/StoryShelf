import type { InferRow } from "../db/define-table.ts";
import type { captureJobs } from "../db/tables/capture.ts";
/**
 * Row types of `capture_jobs`, the database queue (ADR 0006, decision 4).
 *
 * One table holds two kinds of row, told apart by `entry`:
 *
 * - a **job** row (`id` = job id, `jobId` = its own id) carries delivery state: `status` is
 *   `queued | running | exhausting | done | failed | cancelled`, `attempt` counts the attempts
 *   started so far (an `exhausting` job counts its exhausted-job hook runs too, numbered after the
 *   last allowed attempt), and `visibleAt` is when a queued job may next be claimed;
 * - an **attempt** row (`id` = `<jobId>:<attempt>`) is one claim of a job, created by a unique-key
 *   insert. It holds the `owner`, the lease expiry (in `visibleAt`) and, once over, its outcome:
 *   `status` is `running | done | failed | expired`.
 *
 * `visibleAt` is non-null only while a row is a poll candidate (a queued job row, a running attempt
 * row), so the poll is one indexed range query that reads at most one row.
 */

/** Which of the two row kinds of `capture_jobs` a row is. */
export type CaptureJobEntry = "job" | "attempt";

/**
 * What a job does: render a build or shard, publish a zip, deliver a build state (`notify`) or
 * deliver one review request to one recipient (`review-request`, ADR 0040).
 */
export type CaptureJobKind = "capture" | "publish" | "notify" | "review-request";

/** The statuses come from the transition tables that gate every write of them (ADR 0046). */
export type { CaptureAttemptStatus, CaptureJobStatus } from "../lifecycle/job-lifecycle.ts";

/** One row of `capture_jobs`: a job, or one attempt at it. */
export interface CaptureJobRow extends InferRow<typeof captureJobs> {}
