/**
 * The delivery log (#1527): one row per send attempt to a project webhook or git link. Writers use
 * {@link DeliveryLogModel.recordQuietly}, which never throws, so a log failure cannot fail or delay a
 * send. A row never holds a body, a header, a token or a URL beyond its origin: {@link
 * redactDeliveryError} is applied on every write, whoever the caller is.
 */
import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { SQL, SQLWrapper, Table } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { Logger } from "../logger.ts";
import type {
  DeliveryLogRow,
  DeliveryOutcome,
  DeliveryTargetKind,
} from "../schema/delivery-log.ts";
import { deleteInBatches } from "../utils/batched-delete.ts";
import { deliveryFailureText } from "../utils/delivery-error.ts";
import { redactUrlForLog } from "../utils/http.ts";
import { redactSecrets } from "../utils/redact.ts";
import { ulid } from "../utils/ulid.ts";
import { col } from "./columns.ts";

/** Rows older than this are pruned by the retention sweep (a config-file setting later, ADR 0056). */
export const DELIVERY_LOG_RETENTION_DAYS = 30;

/** Longest error text stored on a row. */
export const DELIVERY_ERROR_MAX_LENGTH = 500;

/** Rows per page of {@link DeliveryLogModel.deliveriesFor} unless the caller asks for fewer. */
export const DELIVERY_PAGE_SIZE = 20;

/** Most rows {@link DeliveryLogModel.summaryFor} reads for one project and kind. */
const SUMMARY_READ_LIMIT = 500;

/** Tables required by {@link DeliveryLogModel}. */
export interface DeliveryLogTables {
  deliveryLog: Table;
}

/** What a writer reports about one send attempt. */
export interface DeliveryRecord {
  projectId: string;
  targetKind: DeliveryTargetKind;
  targetId: string;
  event: string;
  outcome: DeliveryOutcome;
  httpStatus?: number | null;
  /** Raw error text or error; redacted before it is stored. */
  error?: unknown;
  /** When the attempt ended; defaults to now. */
  at?: Date;
}

/** One target's deliveries: its log. `hasMore` is true when an older page exists. */
export interface DeliveryPage {
  rows: DeliveryLogRow[];
  hasMore: boolean;
}

/** What the project tabs show beside a target: its latest attempt and recent counts. */
export interface DeliverySummary {
  targetId: string;
  lastAt: string;
  lastOutcome: string;
  lastHttpStatus: number | null;
  delivered: number;
  failed: number;
}

/** The target a log is read for. */
export interface DeliveryTarget {
  projectId: string;
  targetKind: DeliveryTargetKind;
  targetId: string;
}

const URL_IN_TEXT = /https?:\/\/[^\s"'<>)\]]+/giu;

/**
 * Error text fit to store: an HTTP failure as its status alone (`deliveryFailureText`), every URL cut to its origin, secrets redacted, whitespace collapsed and
 * the whole capped. Never throws; a non-string error contributes its message only.
 */
export function redactDeliveryError(error: unknown): string | null {
  if (error === undefined || error === null) return null;
  const raw = error instanceof Error || typeof error === "string" ? deliveryFailureText(error) : "";
  const origins = raw.replaceAll(URL_IN_TEXT, (url) => {
    try {
      return redactUrlForLog(url);
    } catch {
      return "[url]";
    }
  });
  const text = redactSecrets(origins).replaceAll(/\s+/gu, " ").trim();
  if (text.length === 0) return null;
  return text.length > DELIVERY_ERROR_MAX_LENGTH ? text.slice(0, DELIVERY_ERROR_MAX_LENGTH) : text;
}

/** Data operations for the delivery log. */
export class DeliveryLogModel {
  private readonly db: DatabaseAdapter;
  private readonly tables: DeliveryLogTables;

  constructor(db: DatabaseAdapter, tables?: DeliveryLogTables) {
    this.db = db;
    this.tables = tables ?? { deliveryLog: db.tables.deliveryLog };
  }

  /** Append one row. Throws on a database error: writers call {@link recordQuietly}. */
  async record(entry: DeliveryRecord): Promise<DeliveryLogRow> {
    const row: DeliveryLogRow = {
      id: ulid(),
      projectId: entry.projectId,
      targetKind: entry.targetKind,
      targetId: entry.targetId,
      event: entry.event.slice(0, 128),
      outcome: entry.outcome,
      httpStatus: entry.httpStatus ?? null,
      error: entry.outcome === "delivered" ? null : redactDeliveryError(entry.error),
      createdAt: (entry.at ?? new Date()).toISOString(),
    };
    await this.db.insert(this.tables.deliveryLog, row);
    return row;
  }

  /** Append one row; a failure is logged and swallowed so a send is never failed by its log. */
  async recordQuietly(entry: DeliveryRecord, logger?: Logger): Promise<void> {
    try {
      await this.record(entry);
    } catch (err) {
      logger?.warn({ err, targetId: entry.targetId }, "could not write the delivery log");
    }
  }

  /** A target's attempts, newest first; `offset` pages back through older ones. */
  async deliveriesFor(
    target: DeliveryTarget,
    paging: { limit?: number; offset?: number } = {},
  ): Promise<DeliveryPage> {
    const limit = Math.max(1, paging.limit ?? DELIVERY_PAGE_SIZE);
    const rows = (await this.db.list(this.tables.deliveryLog, {
      where: and(
        eq(this.col("projectId"), target.projectId),
        eq(this.col("targetKind"), target.targetKind),
        eq(this.col("targetId"), target.targetId),
      ),
      orderBy: this.newestFirst(),
      limit: limit + 1,
      offset: paging.offset ?? 0,
    })) as unknown as DeliveryLogRow[];
    return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
  }

  /**
   * Per-target summary of a project's most recent attempts of one kind (at most the newest
   * {@link SUMMARY_READ_LIMIT} rows), keyed by target id.
   */
  async summaryFor(
    projectId: string,
    targetKind: DeliveryTargetKind,
  ): Promise<Map<string, DeliverySummary>> {
    const rows = (await this.db.list(this.tables.deliveryLog, {
      where: and(eq(this.col("projectId"), projectId), eq(this.col("targetKind"), targetKind)),
      orderBy: this.newestFirst(),
      limit: SUMMARY_READ_LIMIT,
    })) as unknown as DeliveryLogRow[];
    const summaries = new Map<string, DeliverySummary>();
    for (const row of rows) {
      const found = summaries.get(row.targetId);
      const summary = found ?? {
        targetId: row.targetId,
        lastAt: row.createdAt,
        lastOutcome: row.outcome,
        lastHttpStatus: row.httpStatus,
        delivered: 0,
        failed: 0,
      };
      if (row.outcome === "delivered") summary.delivered += 1;
      else summary.failed += 1;
      summaries.set(row.targetId, summary);
    }
    return summaries;
  }

  /** Failed attempts of every project since `sinceIso`, newest first (admin Deliveries tab, #1523). */
  async listFailed(
    sinceIso: string,
    paging: { limit: number; offset: number },
  ): Promise<DeliveryLogRow[]> {
    return (await this.db.list(this.tables.deliveryLog, {
      where: this.failedSince(sinceIso),
      orderBy: this.newestFirst(),
      ...paging,
    })) as unknown as DeliveryLogRow[];
  }

  /** How many attempts {@link listFailed} would list. */
  async countFailed(sinceIso: string): Promise<number> {
    return await this.db.count(this.tables.deliveryLog, this.failedSince(sinceIso));
  }

  /**
   * Newest first, by id. Two attempts can end in the same millisecond (a refusal and its retry), and
   * `created_at` alone left their order to the database. Ids are monotonic ULIDs that carry the
   * time they were made, so their order is the order the rows were written.
   */
  private newestFirst(): SQL {
    return desc(this.col("id"));
  }

  private failedSince(sinceIso: string): SQL {
    return sql`${eq(this.col("outcome"), "failed")} and ${gte(this.col("createdAt"), sinceIso)}`;
  }

  /** Delete rows older than `cutoffIso` in bounded batches; returns the number removed. */
  async purgeBefore(cutoffIso: string): Promise<number> {
    return await deleteInBatches(
      this.db,
      this.tables.deliveryLog,
      lt(this.col("createdAt"), cutoffIso),
      asc(this.col("id")),
    );
  }

  private col(name: string): SQLWrapper {
    return col(this.tables.deliveryLog, name);
  }
}
