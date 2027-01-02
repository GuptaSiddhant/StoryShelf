/**
 * Baseline preparation (ADR 0039, "activation") on SQLite: each baseline is prepared by the shared
 * steps, but which ones, and in what order, is SQLite's own. The write lock is held throughout, so
 * there is no lock order to keep and no fence to take per owner: orphaned pins go first, then one
 * statement plans the baselines that still need a visit (#1495).
 */
import type { Baseline } from "@storyshelf/core/schema";
import { sql } from "drizzle-orm";
import {
  prepareBaseline,
  releasePins,
  tally,
  type Prepared,
  type PreparationResult,
  type Run,
} from "../lifecycle/baseline-preparation.ts";
import { speakingSql, sqliteLifecycle } from "./lifecycle-dialect.ts";
import { inTransaction } from "./lifecycle-transaction.ts";
import { planPreparation } from "./prepared-baselines.ts";

/** Knobs of {@link prepareBaselineReferences}. */
export interface PrepareOptions {
  /** Skip baselines provably prepared already (default). `false` runs every one through the loop, for equivalence tests. */
  skipPrepared?: boolean;
}

/**
 * Prepare the baseline pins in one write transaction. `beforeCommit` runs after the last baseline
 * and before the commit. A recorded source that is tombstoned or in another project stops the run
 * with a `BaselineSourceIntegrityError`, and everything rolls back.
 */
export async function prepareBaselineReferences(
  path: string,
  beforeCommit?: () => Promise<void>,
  options: PrepareOptions = {},
): Promise<PreparationResult> {
  const dialect = sqliteLifecycle(path);
  return await inTransaction(path, async (db) => {
    const run: Run = { dialect, tx: speakingSql(db) };
    await releaseOrphanedPins(run);
    // After the orphan release, so the plan sees the pins the loop would see (#1495).
    const plan = planPreparation(db, options.skipPrepared ?? true);
    const outcomes: Prepared[] = [];
    for (const id of plan.pending) {
      // oxlint-disable-next-line no-await-in-loop -- one baseline at a time: a failure must stop the rest before the rollback
      const baseline = (await run.tx.store.get(
        dialect.tables.baselines,
        id,
      )) as unknown as Baseline;
      // oxlint-disable-next-line no-await-in-loop -- as above
      outcomes.push(await prepareBaseline(run, baseline));
    }
    await beforeCommit?.();
    const result = tally(outcomes);
    return { ...result, protected: result.protected + plan.alreadyPrepared };
  });
}

/**
 * Drop the pins of baseline owners that cannot justify one: the baseline row is gone, or it records
 * neither a source build nor a snapshot. While retention was paused (or before it existed) the
 * unfenced path could clear a baseline's provenance or delete the baseline without releasing its
 * pin, and the plan only names baselines that still record a source, so such a pin would keep an
 * unrelated build protected for good.
 */
async function releaseOrphanedPins(run: Run): Promise<void> {
  const orphaned = await run.tx
    .query(sql`SELECT DISTINCT r.project_id, r.owner_id FROM build_references r
    WHERE r.owner_type = 'baseline' AND NOT EXISTS (
      SELECT 1 FROM baselines b WHERE b.id = r.owner_id
        AND (b.source_build_id IS NOT NULL OR b.snapshot_id IS NOT NULL))`);
  for (const row of orphaned) {
    const owner = { projectId: String(row["project_id"]), id: String(row["owner_id"]) };
    // oxlint-disable-next-line no-await-in-loop -- one owner's pins at a time, in one transaction
    await releasePins(run, { ...owner, type: "baseline" });
  }
}
