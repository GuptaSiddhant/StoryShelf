/** Read-only queue health for the admin Jobs tab (issue #1521): counts and ages, no new schema. */
import type { DatabaseAdapter } from "../adapters/database.ts";
import { CaptureJobModel } from "../models/capture-job.ts";
import type { CaptureJobKind, CaptureJobRow } from "../schema/capture-job.ts";

/** The two queues of a server: capture and publish share the main one (ADR 0040). */
export type QueueName = "main" | "notify";

/** Which job kinds each queue carries. */
export const QUEUE_KINDS: Record<QueueName, readonly CaptureJobKind[]> = {
  main: ["capture", "publish"],
  notify: ["notify", "review-request"],
};

/** The window the "last 24 h" figures cover. */
export const STATS_WINDOW_MS = 24 * 60 * 60 * 1000;

/** One queue's health. */
export interface QueueStats {
  queue: QueueName;
  queued: number;
  running: number;
  /** When the oldest queued job became claimable, or null when none is queued. */
  oldestQueuedAt: string | null;
  leasesExpired24h: number;
  exhausted24h: number;
}

/**
 * Health of every queue at `now`; counts only, through the existing indexes. `summaryOnly` (the
 * Overview tile) skips the running and expired-lease counts and reports them as 0.
 */
export async function queueStats(
  db: DatabaseAdapter,
  now: Date,
  options: { summaryOnly?: boolean } = {},
): Promise<QueueStats[]> {
  const jobs = new CaptureJobModel(db);
  const since = new Date(now.getTime() - STATS_WINDOW_MS).toISOString();
  return await Promise.all(
    (Object.keys(QUEUE_KINDS) as QueueName[]).map(async (queue) => {
      const kinds = QUEUE_KINDS[queue];
      const perKind = await Promise.all(
        kinds.map(async (kind) => ({
          queued: await jobs.countByStatus(kind, ["queued"]),
          running: options.summaryOnly
            ? 0
            : await jobs.countByStatus(kind, ["running", "exhausting"]),
          oldest: await jobs.oldestQueuedVisibleAt(kind),
        })),
      );
      const oldest = perKind
        .map((entry) => entry.oldest)
        .filter((at): at is string => at !== null)
        .toSorted()[0];
      return {
        queue,
        queued: perKind.reduce((sum, entry) => sum + entry.queued, 0),
        running: perKind.reduce((sum, entry) => sum + entry.running, 0),
        oldestQueuedAt: oldest ?? null,
        leasesExpired24h: options.summaryOnly ? 0 : await jobs.countExpiredAttempts(kinds, since),
        exhausted24h: await jobs.countExhausted(kinds, since),
      };
    }),
  );
}

/** One page of jobs that ran out of retries in the last 24 h, with the total. */
export async function exhaustedJobs(
  db: DatabaseAdapter,
  now: Date,
  page: { limit: number; offset: number },
): Promise<{ total: number; rows: CaptureJobRow[] }> {
  const jobs = new CaptureJobModel(db);
  const since = new Date(now.getTime() - STATS_WINDOW_MS).toISOString();
  const kinds = [...QUEUE_KINDS.main, ...QUEUE_KINDS.notify];
  return {
    total: await jobs.countExhausted(kinds, since),
    rows: await jobs.listExhausted(kinds, since, page),
  };
}
