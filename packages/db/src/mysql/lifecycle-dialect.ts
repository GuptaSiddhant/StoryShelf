/**
 * MySQL's half of the build retention lifecycle (ADR 0039): how it locks, over InnoDB row locks taken
 * in the order the shared operations ask for them (`lifecycle/build-reference-lifecycle.ts`), which
 * is the order Postgres uses:
 *
 * - an owner's `build_reference_generations` row is locked `FOR UPDATE`, which is the fence. It is
 *   created with `INSERT ... ON DUPLICATE KEY UPDATE`, which takes the row's exclusive lock at once:
 *   `INSERT IGNORE` would take a shared lock first, and two writers upgrading a shared lock to
 *   `FOR UPDATE` deadlock;
 * - each referenced build row is locked `FOR SHARE`, which conflicts with a tombstone's `FOR UPDATE`
 *   of the same row, so an admission and a deletion claim of one build cannot both win;
 * - a use and a collector's claim of one hash take a named lock (`content-uses.ts`).
 *
 * Every transaction runs at READ COMMITTED on a connection of its own, and repeatable work runs again
 * when InnoDB picks it as a deadlock victim (`lifecycle-transaction.ts`).
 */
import type { BuildReferenceOwner } from "@storyshelf/core/adapter/database";
import { sql, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { Dialect, LifecycleTx } from "../lifecycle/dialect.ts";
import { advance, ownedBy } from "../lifecycle/references.ts";
import { claimContent, recordContentUses } from "./content-uses.ts";
import {
  chunks,
  inTransaction,
  instant,
  type LifecyclePool,
  type MysqlTx,
} from "./lifecycle-transaction.ts";
import { schema } from "./schema/index.ts";

/** The lifecycle's dialect over a mysql2/promise pool; each transaction borrows a connection. */
export function mysqlLifecycle(pool: LifecyclePool): Dialect {
  return {
    tables: schema,
    transaction: async (work, fn) =>
      await inTransaction(pool, async (tx) => await fn(speakingSql(tx)), work === "repeatable"),
    lockFence,
    advance,
    forUpdate: sql`FOR UPDATE`,
    forShare: sql`FOR SHARE`,
    ignoreDuplicate: (column) =>
      sql`ON DUPLICATE KEY UPDATE ${sql.identifier(column)} = ${sql.identifier(column)}`,
    instant: (iso) => sql`${instant(iso)}`,
    addReference,
    recordReleases,
    content: {
      recordContentUses: async (...use) => await recordContentUses(pool, ...use),
      claimContent: async (...claim) => await claimContent(pool, ...claim),
    },
  };
}

const renderer = new MySqlDialect();

/** The transaction as the shared operations use it: each statement rendered to text and `?` values. */
function speakingSql({ query, run, store }: MysqlTx): LifecycleTx {
  return {
    query: async (statement) => await query(...rendered(statement)),
    run: async (statement) => {
      await run(...rendered(statement));
    },
    remove: async (statement) => await run(...rendered(statement)),
    store,
  };
}

function rendered(statement: SQL): [text: string, values: unknown[]] {
  const { sql: text, params } = renderer.sqlToQuery(statement);
  return [text, params];
}

/** Create the owner's generation row at zero if needed, then lock it `FOR UPDATE` (see the file's head). */
async function lockFence(tx: LifecycleTx, owner: BuildReferenceOwner): Promise<number> {
  await tx.run(sql`INSERT INTO build_reference_generations (project_id, owner_type, owner_id, generation)
    VALUES (${owner.projectId}, ${owner.type}, ${owner.id}, 0)
    ON DUPLICATE KEY UPDATE generation = generation`);
  const rows = await tx.query(sql`SELECT generation FROM build_reference_generations
    WHERE ${ownedBy(owner)} FOR UPDATE`);
  return Number(rows[0]?.["generation"]);
}

/**
 * Read, then insert: the count MySQL reports for an upsert does not tell a new row from an old one.
 * The owner's fence is held, so no writer changes its pins in between.
 */
async function addReference(
  tx: LifecycleTx,
  owner: BuildReferenceOwner,
  buildId: string,
): Promise<boolean> {
  const present = await tx.query(
    sql`SELECT 1 FROM build_references WHERE ${ownedBy(owner)} AND build_id = ${buildId}`,
  );
  if (present.length > 0) return false;
  await tx.run(sql`INSERT INTO build_references (project_id, owner_type, owner_id, build_id)
    VALUES (${owner.projectId}, ${owner.type}, ${owner.id}, ${buildId})`);
  return true;
}

/** One statement per slice of hashes: MySQL has no array to bind, so the text grows with the list. */
async function recordReleases(
  tx: LifecycleTx,
  buildId: string,
  hashes: readonly string[],
  releasedAt: string,
): Promise<void> {
  const at = instant(releasedAt);
  for (const slice of chunks(hashes)) {
    const rows = sql.join(
      slice.map((hash) => sql`(${buildId}, ${hash}, ${at})`),
      sql`, `,
    );
    // oxlint-disable-next-line no-await-in-loop -- bounded statements, in order
    await tx.run(sql`INSERT INTO build_content_releases (build_id, content_hash, released_at)
      VALUES ${rows} ON DUPLICATE KEY UPDATE released_at = released_at`);
  }
}
