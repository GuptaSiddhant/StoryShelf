/**
 * Failed deliveries for the admin Deliveries tab (#1523), read from the two places a send can end
 * badly: `notify` jobs that ran out of retries (chat, email and push channels) and `delivery_log`
 * rows with outcome `failed` (webhooks and git links). A git link's `notify` job writes both, so
 * link jobs are left out of the job side. Read-only; nothing here re-sends.
 */
import type { DatabaseAdapter } from "../adapters/database.ts";
import { CaptureJobModel } from "../models/capture-job.ts";
import { DeliveryLogModel } from "../models/delivery-log.ts";
import type { CaptureJobRow } from "../schema/capture-job.ts";
import { QUEUE_KINDS, STATS_WINDOW_MS } from "./queue-stats.ts";

/** The window of the table: failures in the last 7 days. */
export const DELIVERIES_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** The window of the Overview tile: the last 24 hours. */
export const DELIVERIES_TILE_WINDOW_MS = STATS_WINDOW_MS;

/** Most exhausted jobs read for one request; the job side is filtered in memory. */
const JOB_READ_LIMIT = 500;

/** What was being delivered to: a channel (chat, email, push), a webhook or a git link. */
export type FailedDeliveryKind = "channel" | "webhook" | "git-link";

/** One failed delivery from either source; the error is already redacted. */
export interface FailedDelivery {
  id: string;
  kind: FailedDeliveryKind;
  projectId: string | null;
  /** The channel, webhook or git link id. */
  targetId: string | null;
  buildId: string | null;
  at: string;
  /** Attempts used, for a job; null for a log row. */
  attempts: number | null;
  httpStatus: number | null;
  error: string | null;
}

interface JobData {
  channelId?: unknown;
  linkId?: unknown;
}

function jobData(row: CaptureJobRow): JobData {
  try {
    const parsed = JSON.parse(row.payload ?? "{}") as { data?: JobData };
    return parsed.data ?? {};
  } catch {
    return {};
  }
}

/** Exhausted notify jobs for a channel; a link's job is covered by its `delivery_log` row. */
async function channelJobs(db: DatabaseAdapter, since: string): Promise<FailedDelivery[]> {
  const rows = await new CaptureJobModel(db).listExhausted(QUEUE_KINDS.notify, since, {
    limit: JOB_READ_LIMIT,
    offset: 0,
  });
  return rows
    .map((row) => ({ row, data: jobData(row) }))
    .filter(({ data }) => typeof data.linkId !== "string" || data.linkId.length === 0)
    .map(({ row, data }) => ({
      id: row.id,
      kind: "channel" as const,
      projectId: null,
      targetId: typeof data.channelId === "string" ? data.channelId : null,
      buildId: row.buildId,
      at: row.finishedAt ?? row.updatedAt,
      attempts: row.attempt,
      httpStatus: null,
      error: row.error,
    }));
}

/** The failed deliveries since `now - windowMs`, newest first: one page, and the total. */
export async function failedDeliveries(
  db: DatabaseAdapter,
  now: Date,
  page: { limit: number; offset: number },
  windowMs: number = DELIVERIES_WINDOW_MS,
): Promise<{ total: number; rows: FailedDelivery[] }> {
  const since = new Date(now.getTime() - windowMs).toISOString();
  const log = new DeliveryLogModel(db);
  const upTo = page.offset + page.limit;
  const [jobs, logRows, logTotal] = await Promise.all([
    channelJobs(db, since),
    log.listFailed(since, { limit: upTo, offset: 0 }),
    log.countFailed(since),
  ]);
  const fromLog: FailedDelivery[] = logRows.map((row) => ({
    id: row.id,
    kind: row.targetKind === "webhook" ? "webhook" : "git-link",
    projectId: row.projectId,
    targetId: row.targetId,
    buildId: null,
    at: row.createdAt,
    attempts: null,
    httpStatus: row.httpStatus,
    error: row.error,
  }));
  const merged = [...jobs, ...fromLog].toSorted((a, b) => b.at.localeCompare(a.at));
  return { total: jobs.length + logTotal, rows: merged.slice(page.offset, upTo) };
}

/** The count of failures in the last 24 hours, for the Overview tile. */
export async function failedDeliveryCount(db: DatabaseAdapter, now: Date): Promise<number> {
  const since = new Date(now.getTime() - DELIVERIES_TILE_WINDOW_MS).toISOString();
  const [jobs, logTotal] = await Promise.all([
    channelJobs(db, since),
    new DeliveryLogModel(db).countFailed(since),
  ]);
  return jobs.length + logTotal;
}
