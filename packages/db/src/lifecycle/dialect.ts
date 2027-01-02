/**
 * What the retention lifecycle needs of a database that SQL databases do differently (ADR 0041,
 * decision 5; ADR 0039). The operations in this folder are written once on top of it. What decides
 * who waits for whom, the fence, the row locks, the transaction and its retries, stays in each
 * dialect's own folder, next to the reasons for it.
 *
 * Internal to this package, and small on purpose: a member is added when a lifecycle statement needs
 * it, never in advance. Types only, no import of a core model (#1242 moves this layer below core).
 */
import type {
  BuildReferenceLifecycle,
  BuildReferenceOwner,
  TxStore,
} from "@storyshelf/core/adapter/database";
import type { SQL, Table } from "drizzle-orm";

/** One row, keyed by column name. */
export type Row = Record<string, unknown>;

/**
 * An open transaction at READ COMMITTED: every statement sees what other sessions committed before it
 * started. The operations rely on it, because they take a lock and then read what its previous holder
 * left, so a dialect sets the level itself and never inherits the server's default.
 */
export interface LifecycleTx {
  /** Read rows. */
  query: (statement: SQL) => Promise<Row[]>;
  /** Write; how many rows changed is not reported, because the databases count an upsert differently. */
  run: (statement: SQL) => Promise<void>;
  /** Run a `DELETE` and count the rows it removed (`RETURNING`, or the driver's count). */
  remove: (statement: SQL) => Promise<number>;
  /** The handle domain writes use, in the same transaction. */
  store: TxStore;
}

/**
 * Whether a transaction may run again after the database rolled it back to break a deadlock.
 * `repeatable`: the work is this folder's own SQL, so a second run is the same as one run. `once`:
 * the work calls back into the caller (or is a boot step), so the failure reaches the caller instead.
 * Every call says which, so a callback can never be repeated by default.
 */
export type TransactionWork = "repeatable" | "once";

/** One SQL database, as far as the retention lifecycle is concerned. */
export interface Dialect {
  /** The dialect's own table objects, for reads through {@link LifecycleTx.store}. */
  readonly tables: Readonly<Record<"baselines" | "builds" | "snapshots", Table>>;
  /** Run `fn` in one transaction: it commits when `fn` resolves and rolls back when it throws. */
  transaction<R>(work: TransactionWork, fn: (tx: LifecycleTx) => Promise<R>): Promise<R>;
  /**
   * The fence: answer the owner's generation, zero when it has none, and let no one else move it
   * until the transaction ends. Every reference writer takes it before it reads or writes anything of
   * the owner. A dialect that locks rows creates the generation row here, to have one to lock.
   */
  lockFence(tx: LifecycleTx, owner: BuildReferenceOwner): Promise<number>;
  /**
   * Move the owner's generation on by one; every reference mutation does, with the fence held. SQLite
   * creates the row here, where the others update the one their fence created.
   */
  advance(tx: LifecycleTx, owner: BuildReferenceOwner): Promise<void>;
  /** Ends a `SELECT` that locks its rows exclusively: a tombstone, or a step of a deletion. */
  readonly forUpdate: SQL;
  /** Ends a `SELECT` whose rows must not change but may be shared: an admission. Conflicts with {@link forUpdate}. */
  readonly forShare: SQL;
  /** Ends an `INSERT` that leaves an existing row as it is; `column` is any column of the key. */
  ignoreDuplicate(column: string): SQL;
  /** An ISO instant as the value a timestamp column holds. */
  instant(iso: string): SQL;
  /** Pin the build for the owner, whose fence is held; true when the pin was not there yet. */
  addReference(tx: LifecycleTx, owner: BuildReferenceOwner, buildId: string): Promise<boolean>;
  /** Insert one `build_content_releases` row per hash (distinct, tens of thousands), skipping recorded ones. */
  recordReleases(
    tx: LifecycleTx,
    buildId: string,
    hashes: readonly string[],
    releasedAt: string,
  ): Promise<void>;
  /**
   * The two operations that must exclude each other per hash before a row to lock exists. Their locks
   * and statement shapes differ too much to share (advisory locks, named locks, SQLite's one writer).
   */
  readonly content: Pick<BuildReferenceLifecycle, "recordContentUses" | "claimContent">;
}
