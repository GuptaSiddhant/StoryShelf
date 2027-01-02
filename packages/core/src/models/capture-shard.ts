/** Shard rows of a sharded capture: the plan, the render slices, and the finalize claim. */
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type { SQL, Table } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { CaptureShard, CaptureShardKind } from "../schema/capture-shard.ts";
import { ulid } from "../utils/ulid.ts";
import { col } from "./columns.ts";
import type { JobHold } from "./job-hold.ts";

/** Tables required by {@link CaptureShardModel}. */
export interface CaptureShardTables {
  captureShards: Table;
}

/** A render shard to create: its JSON payload (the slice of stories and engines). */
export interface NewRenderShard {
  payload: string;
}

/** Data operations for the stages of a sharded capture. */
export class CaptureShardModel {
  readonly #db: DatabaseAdapter;
  readonly #table: Table;
  readonly #hold: JobHold | undefined;
  /** What this model's finalize claim is told apart by, in the claim row's `payload`. */
  readonly #claim: string;

  /** With `hold` (the model of a running job), its writes apply only while the job is that attempt's. */
  constructor(db: DatabaseAdapter, tables?: CaptureShardTables, hold?: JobHold) {
    this.#db = db;
    this.#hold = hold;
    this.#claim = JSON.stringify({ claim: ulid(), jobId: hold?.jobId, attempt: hold?.attempt });
    this.#table = (tables ?? { captureShards: db.tables.captureShards }).captureShards;
  }

  async get(id: string): Promise<CaptureShard | null> {
    return (await this.#db.get(this.#table, id)) as unknown as CaptureShard | null;
  }

  /** Every row of a build, in plan, render, finalize and ordinal order. */
  async listForBuild(buildId: string): Promise<CaptureShard[]> {
    const rows = (await this.#db.list(this.#table, {
      where: eq(col(this.#table, "buildId"), buildId),
      orderBy: asc(col(this.#table, "ordinal")),
    })) as unknown as CaptureShard[];
    return rows.toSorted((a, b) => kindRank(a.kind) - kindRank(b.kind) || a.ordinal - b.ordinal);
  }

  async renderShards(buildId: string): Promise<CaptureShard[]> {
    return (await this.listForBuild(buildId)).filter((row) => row.kind === "render");
  }

  async plan(buildId: string): Promise<CaptureShard | null> {
    // One row by its fixed id, not the build's whole list: a retried shard reads it per report.
    return (await this.#db.get(this.#table, `${buildId}:plan`)) as unknown as CaptureShard | null;
  }

  /** Forget every stage of a build: a new plan (retry, recovery) starts clean. */
  async clearBuild(buildId: string): Promise<void> {
    const rows = await this.listForBuild(buildId);
    await this.#hold?.check();
    await Promise.all(
      rows.map(async (row) => {
        await this.#db.remove(this.#table, row.id);
      }),
    );
  }

  /**
   * Record a plan: the plan row (already `done`, it ran) and one `pending` render shard per slice.
   * Returns the render shards in ordinal order.
   */
  async createPlan(
    projectId: string,
    buildId: string,
    plan: { attemptId: string | null; payload: string; result: string },
    shards: NewRenderShard[],
  ): Promise<CaptureShard[]> {
    const now = new Date().toISOString();
    await this.#db.insert(this.#table, {
      ...base(projectId, buildId, "plan", 0, now),
      id: `${buildId}:plan`,
      status: "done",
      attemptId: plan.attemptId,
      payload: plan.payload,
      result: plan.result,
      startedAt: now,
      finishedAt: now,
    });
    return await Promise.all(
      shards.map(
        async (shard, index) =>
          (await this.#db.insert(this.#table, {
            ...base(projectId, buildId, "render", index + 1, now),
            id: ulid(),
            payload: shard.payload,
          })) as unknown as CaptureShard,
      ),
    );
  }

  /** Mark a shard running. A shard already done stays done: this run is a redelivered duplicate. */
  async markRunning(id: string): Promise<void> {
    const now = new Date().toISOString();
    await this.#unlessDone(id, { status: "running", startedAt: now, updatedAt: now });
  }

  /** Finish a shard with its outcome (JSON). Idempotent: a redelivered shard overwrites its own result. */
  async complete(id: string, result: string): Promise<void> {
    const now = new Date().toISOString();
    const values = { status: "done", result, error: null, finishedAt: now, updatedAt: now };
    await (this.#hold === undefined
      ? this.#db.update(this.#table, id, values)
      : this.#db.updateWhere(this.#table, id, values, this.#hold.isMine()));
  }

  /**
   * A failed run that will be retried: back to `pending`, remembering why. Ignored for a shard
   * already done, whose result a failing duplicate must not undo.
   */
  async retry(id: string, error: string): Promise<void> {
    await this.#unlessDone(id, {
      status: "pending",
      error,
      updatedAt: new Date().toISOString(),
    });
  }

  /** The shard's last try failed. Ignored for a shard already done, like {@link retry}. */
  async fail(id: string, error: string): Promise<void> {
    const now = new Date().toISOString();
    await this.#unlessDone(id, { status: "failed", error, finishedAt: now, updatedAt: now });
  }

  /**
   * A queue that redelivers (at-least-once) can run one shard twice. Whichever finishes first wins;
   * the other must not move the row out of `done`: one conditional write, which a run that lost its
   * job also fails.
   */
  async #unlessDone(id: string, patch: Record<string, unknown>): Promise<void> {
    await this.#db.updateWhere(
      this.#table,
      id,
      patch,
      allOf(ne(col(this.#table, "status"), "done"), this.#hold?.isMine()),
    );
  }

  /**
   * Try to become the one worker that finalizes the build. The claim row's primary key is
   * `<buildId>:finalize`, so inserting it succeeds for exactly one caller on every database;
   * everyone else gets a key conflict, which this reports as `false`.
   *
   * A claim still `running` after {@link FINALIZE_STALE_MS} belonged to a worker that died
   * mid-finalize, and is taken over; so is, at once, one an earlier attempt of this run's own job
   * left behind. The row's `payload` names the claim, so one taker wins, and a claimer only ever
   * closes or gives back its own claim. A claim of the previous release names none.
   */
  async claimFinalize(projectId: string, buildId: string, now = new Date()): Promise<boolean> {
    const id = finalizeId(buildId);
    try {
      await this.#db.insert(this.#table, {
        ...base(projectId, buildId, "finalize", 0, now.toISOString()),
        id,
        status: "running",
        payload: this.#claim,
        startedAt: now.toISOString(),
      });
      return true;
    } catch (error) {
      // A conflict means someone else holds the claim; anything else is a real failure.
      const held = await this.get(id);
      if (held === null) {
        throw error;
      }
      return await this.#takeOverStale(held, now);
    }
  }

  /** The finalize ran to the end: its claim is closed for good. */
  async finishFinalize(buildId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.#onClaim(buildId, { status: "done", finishedAt: now, updatedAt: now });
  }

  /**
   * The finalize failed: give its claim up, so the next run to reduce the build can finalize it. The
   * row stays, dated so far back that any run may take it over: a delete could not be made to spare
   * a claim another run has taken since.
   */
  async releaseFinalize(buildId: string): Promise<void> {
    await this.#onClaim(buildId, {
      startedAt: new Date(0).toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  /** Write the finalize row while it still carries this model's claim. */
  async #onClaim(buildId: string, values: Record<string, unknown>): Promise<void> {
    await this.#db.updateWhere(
      this.#table,
      finalizeId(buildId),
      values,
      eq(col(this.#table, "payload"), this.#claim),
    );
  }

  /** Take over a claim whose holder is gone; of several takers, the one whose claim the row ends up with. */
  async #takeOverStale(held: CaptureShard, now: Date): Promise<boolean> {
    const since = Date.parse(held.startedAt ?? held.createdAt);
    const stale = now.getTime() - since >= FINALIZE_STALE_MS || this.#leftByEarlierAttempt(held);
    if (held.status !== "running" || !stale) {
      return false;
    }
    const payload = col(this.#table, "payload");
    const row = (await this.#db.updateWhere(
      this.#table,
      held.id,
      { payload: this.#claim, startedAt: now.toISOString(), updatedAt: now.toISOString() },
      allOf(
        held.payload === null ? isNull(payload) : eq(payload, held.payload),
        eq(col(this.#table, "status"), "running"),
      ),
    )) as unknown as CaptureShard | null;
    return row?.payload === this.#claim;
  }

  /** Whether an earlier attempt of the job this run holds made the claim: that attempt is over. */
  #leftByEarlierAttempt(held: CaptureShard): boolean {
    const claim = JSON.parse(held.payload ?? "{}") as { jobId?: string; attempt?: number };
    return (
      this.#hold !== undefined &&
      claim.jobId === this.#hold.jobId &&
      (claim.attempt ?? this.#hold.attempt) < this.#hold.attempt
    );
  }
}

/** `and` of the conditions that are given. */
function allOf(first: SQL, ...rest: (SQL | undefined)[]): SQL {
  return and(first, ...rest) ?? first;
}

/**
 * How long a finalize claim may stay `running` before it counts as abandoned. Finalizing is a
 * handful of queries over the build's snapshots, so minutes is long past any healthy run.
 */
export const FINALIZE_STALE_MS = 5 * 60_000;

function finalizeId(buildId: string): string {
  return `${buildId}:finalize`;
}

type NewShardRow = Omit<CaptureShard, "id">;

function base(
  projectId: string,
  buildId: string,
  kind: CaptureShardKind,
  ordinal: number,
  now: string,
): NewShardRow {
  return {
    projectId,
    buildId,
    kind,
    ordinal,
    status: "pending",
    attemptId: null,
    payload: null,
    result: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function kindRank(kind: CaptureShardKind): number {
  return kind === "plan" ? 0 : kind === "render" ? 1 : 2;
}
