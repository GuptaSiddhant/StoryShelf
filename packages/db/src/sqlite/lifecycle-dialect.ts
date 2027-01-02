/**
 * SQLite's half of the build retention lifecycle (ADR 0039): how it locks. A file has one writer, and
 * every lifecycle transaction begins with `BEGIN IMMEDIATE` on a connection of its own
 * (`lifecycle-transaction.ts`), so it holds the database's write lock from its first statement:
 *
 * - the fence is a plain read of the owner's generation, which no one else can move meanwhile. It
 *   creates no row: an owner without one is at zero, and `advance` writes its first;
 * - there is no row to lock, so `forUpdate` and `forShare` are empty. An admission and a deletion
 *   claim of one build cannot both win because the second starts after the first has committed;
 * - a use and a collector's claim of one hash exclude each other the same way (`content-uses.ts`).
 *
 * With one writer there is no deadlock to break, so nothing is ever repeated.
 */
import type { BuildReferenceOwner } from "@storyshelf/core/adapter/database";
import { sql } from "drizzle-orm";
import type { DatabaseSync } from "node:sqlite";
import type { Dialect, LifecycleTx, Row } from "../lifecycle/dialect.ts";
import { ownedBy } from "../lifecycle/references.ts";
import { claimContent, recordContentUses } from "./content-uses.ts";
import { inTransaction, transactionStore } from "./lifecycle-transaction.ts";
import { drizzleOver } from "./proxy-executors.ts";
import { schema } from "./schema/index.ts";

/**
 * The lifecycle's dialect over a SQLite file; each transaction opens its own connection to `path`.
 * `onContention` is told each time a transaction finds the write lock taken, before it waits.
 */
export function sqliteLifecycle(path: string, onContention?: () => void): Dialect {
  return {
    tables: schema,
    transaction: async (_work, fn) =>
      await inTransaction(path, async (db) => await fn(speakingSql(db)), onContention),
    lockFence,
    advance,
    forUpdate: sql``,
    forShare: sql``,
    ignoreDuplicate: () => sql`ON CONFLICT DO NOTHING`,
    instant: (iso) => sql`${iso}`,
    addReference,
    recordReleases,
    content: {
      recordContentUses: async (...use) => await recordContentUses(path, ...use),
      claimContent: async (...claim) => await claimContent(path, ...claim),
    },
  };
}

/** The open write transaction as the shared operations use it, over the same prepared statements. */
export function speakingSql(db: DatabaseSync): LifecycleTx {
  const drizzle = drizzleOver(db);
  return {
    query: async (statement) => await drizzle.all<Row>(statement, "objects"),
    run: async (statement) => {
      await drizzle.run(statement);
    },
    remove: async (statement) =>
      (await drizzle.all(sql`${statement} RETURNING 1 AS removed`)).length,
    store: transactionStore(db),
  };
}

/** The owner's generation, zero before its first mutation; the write lock is already held. */
async function lockFence(tx: LifecycleTx, owner: BuildReferenceOwner): Promise<number> {
  const rows = await tx.query(
    sql`SELECT generation FROM build_reference_generations WHERE ${ownedBy(owner)}`,
  );
  return Number(rows[0]?.["generation"] ?? 0);
}

/** An upsert, because the fence leaves an owner's first generation row to its first mutation. */
async function advance(tx: LifecycleTx, owner: BuildReferenceOwner): Promise<void> {
  await tx.run(sql`INSERT INTO build_reference_generations (project_id, owner_type, owner_id, generation)
    VALUES (${owner.projectId}, ${owner.type}, ${owner.id}, 1)
    ON CONFLICT (project_id, owner_type, owner_id) DO UPDATE SET generation = generation + 1`);
}

async function addReference(
  tx: LifecycleTx,
  owner: BuildReferenceOwner,
  buildId: string,
): Promise<boolean> {
  const added =
    await tx.query(sql`INSERT INTO build_references (project_id, owner_type, owner_id, build_id)
    VALUES (${owner.projectId}, ${owner.type}, ${owner.id}, ${buildId})
    ON CONFLICT DO NOTHING RETURNING 1 AS added`);
  return added.length > 0;
}

/**
 * One statement with the hashes as one JSON array: a parameter each would pass SQLite's limit of
 * 32,766. `OR IGNORE`, as `ON CONFLICT` after a `SELECT ... FROM` reads as the join's `ON`.
 */
async function recordReleases(
  tx: LifecycleTx,
  buildId: string,
  hashes: readonly string[],
  releasedAt: string,
): Promise<void> {
  await tx.run(sql`INSERT OR IGNORE INTO build_content_releases (build_id, content_hash, released_at)
    SELECT ${buildId}, value, ${releasedAt} FROM json_each(${JSON.stringify(hashes)})`);
}
