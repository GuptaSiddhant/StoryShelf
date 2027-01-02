/**
 * Postgres' half of the build retention lifecycle (ADR 0039): how it locks. SQLite serializes
 * through its write lock; this takes row locks, in the order the shared operations ask for them
 * (`lifecycle/build-reference-lifecycle.ts`), so each outcome is one the SQLite contract allows:
 *
 * - an owner's `build_reference_generations` row is locked `FOR UPDATE`, which is the fence;
 * - each referenced build row is locked `FOR SHARE`, which conflicts with a tombstone's `FOR UPDATE`
 *   of the same row, so an admission and a deletion claim of one build cannot both win;
 * - a use and a collector's claim of one hash take an advisory lock (`content-uses.ts`).
 *
 * Every transaction runs at READ COMMITTED (`lifecycle-transaction.ts`) and is never repeated.
 */
import type { BuildReferenceOwner } from "@storyshelf/core/adapter/database";
import { sql } from "drizzle-orm";
import type { Dialect, LifecycleTx } from "../lifecycle/dialect.ts";
import { advance, ownedBy } from "../lifecycle/references.ts";
import { claimContent, recordContentUses } from "./content-uses.ts";
import {
  inTransaction,
  instant,
  textRows,
  type LifecycleDatabase,
} from "./lifecycle-transaction.ts";
import { schema } from "./schema/index.ts";

/**
 * The lifecycle's dialect over a Drizzle Postgres database (any driver). `database` is the driver's
 * Drizzle instance, taken as `unknown` and cast once, as `createDrizzlePgAdapter` does.
 */
export function postgresLifecycle(database: unknown): Dialect {
  const db = database as LifecycleDatabase;
  return {
    tables: schema,
    transaction: async (_work, fn) =>
      await inTransaction(
        db,
        async ({ query, store }) =>
          await fn({
            query,
            run: async (statement) => {
              await query(statement);
            },
            remove: async (statement) =>
              (await query(sql`${statement} RETURNING 1 AS removed`)).length,
            store,
          }),
      ),
    lockFence,
    advance,
    forUpdate: sql`FOR UPDATE`,
    forShare: sql`FOR SHARE`,
    ignoreDuplicate: () => sql`ON CONFLICT DO NOTHING`,
    instant,
    addReference,
    recordReleases,
    content: {
      recordContentUses: async (...use) => await recordContentUses(db, ...use),
      claimContent: async (...claim) => await claimContent(db, ...claim),
    },
  };
}

/** Create the owner's generation row at zero if needed, then lock it `FOR UPDATE`. */
async function lockFence(tx: LifecycleTx, owner: BuildReferenceOwner): Promise<number> {
  await tx.run(sql`INSERT INTO build_reference_generations (project_id, owner_type, owner_id, generation)
    VALUES (${owner.projectId}, ${owner.type}, ${owner.id}, 0) ON CONFLICT DO NOTHING`);
  const rows = await tx.query(sql`SELECT generation FROM build_reference_generations
    WHERE ${ownedBy(owner)} FOR UPDATE`);
  return Number(rows[0]?.["generation"]);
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

/** One statement with one bound parameter for the hashes, however many there are. */
async function recordReleases(
  tx: LifecycleTx,
  buildId: string,
  hashes: readonly string[],
  releasedAt: string,
): Promise<void> {
  await tx.run(sql`INSERT INTO build_content_releases (build_id, content_hash, released_at)
    SELECT ${buildId}, h, ${instant(releasedAt)} FROM ${textRows(hashes)} AS h
    ON CONFLICT DO NOTHING`);
}
