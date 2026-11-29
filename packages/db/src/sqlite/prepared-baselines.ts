/**
 * Which baselines boot preparation can skip (ADR 0039, #1495). Preparing visits every baseline that
 * records a source, several statements each, to find that almost all of them are already pinned.
 * One set-based statement names those, so only the rest take the per-baseline loop.
 */
import type { DatabaseSync } from "node:sqlite";

/**
 * Every baseline preparation visits, in id order, with whether it is provably prepared already.
 *
 * "Provably prepared" is exactly the architect's condition (issue #1495, comment 7264674667), and
 * nothing looser: the baseline records a source build in its own project with `retention_state =
 * 'available'`, that build's pin exists, and the baseline owns no pin on any other build. For such a
 * baseline the loop changes nothing (`INSERT OR IGNORE` adds no row, nothing is released, no
 * generation advances), so skipping it cannot hide an integrity error or alter state. Tombstoned,
 * `deleting`, other-project or missing sources, snapshot-only provenance and extra pins all stay on
 * the loop.
 */
const PREPARATION_CANDIDATES_SQL = `
  SELECT b.id, (
    b.source_build_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM builds s
      WHERE s.id = b.source_build_id AND s.project_id = b.project_id AND s.retention_state = 'available'
    )
    AND EXISTS (
      SELECT 1 FROM build_references r
      WHERE r.project_id = b.project_id AND r.owner_type = 'baseline' AND r.owner_id = b.id
        AND r.build_id = b.source_build_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM build_references x
      WHERE x.project_id = b.project_id AND x.owner_type = 'baseline' AND x.owner_id = b.id
        AND x.build_id <> b.source_build_id
    )
  ) AS prepared
  FROM baselines b
  WHERE b.source_build_id IS NOT NULL OR b.snapshot_id IS NOT NULL
  ORDER BY b.id`;

/** The baselines preparation visits: those for the loop, and how many it can skip. */
export interface PreparationPlan {
  /** Baselines that take the per-baseline loop, in id order. */
  pending: string[];
  /** Baselines provably prepared already; counted as protected, not visited. */
  alreadyPrepared: number;
}

/** Plan one preparation pass; `skipPrepared: false` sends every baseline through the loop. */
export function planPreparation(db: DatabaseSync, skipPrepared: boolean): PreparationPlan {
  const rows = db.prepare(PREPARATION_CANDIDATES_SQL).all() as unknown as [string, number][];
  const pending: string[] = [];
  let alreadyPrepared = 0;
  for (const [id, prepared] of rows) {
    if (skipPrepared && prepared === 1) alreadyPrepared += 1;
    else pending.push(id);
  }
  return { pending, alreadyPrepared };
}
