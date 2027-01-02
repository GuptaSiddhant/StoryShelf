/**
 * Baseline preparation (ADR 0039, "activation"): before an adapter exposes `buildReferenceLifecycle`,
 * every baseline that records a source or a snapshot has its proven source build pinned, and pins
 * that no baseline can justify are released. One transaction takes the same locks as the fenced
 * writers, in the same order (owners by key, then builds), so preparation can run beside live traffic
 * and beside another instance that is booting: the second waits on the first's locks and finds
 * nothing left to change.
 *
 * A recorded source that is tombstoned or belongs to another project stops the whole run with a
 * {@link BaselineSourceIntegrityError}; the transaction rolls back and nothing is cleared or guessed.
 */
import {
  BaselineSourceIntegrityError,
  type BuildReferenceOwner,
} from "@storyshelf/core/adapter/database";
import { resolveBaselineOrigin } from "@storyshelf/core/models";
import type { Baseline, Build, Snapshot } from "@storyshelf/core/schema";
import { sql } from "drizzle-orm";
import type { Dialect, LifecycleTx } from "./dialect.ts";
import { inLockOrder, ownedBy, releaseReferences } from "./references.ts";

/** What preparation did with one baseline. */
export type Prepared = "protected" | "unknown" | "unavailable";

/** Counts of {@link Prepared} outcomes: every baseline with a source or a snapshot is in exactly one. */
export interface PreparationResult {
  /** Baselines whose proven source build is now pinned. */
  protected: number;
  /** Baselines whose provenance cannot be proven; they stay unpinned and unknown. */
  unknown: number;
  /** Baselines whose recorded source build row is gone; the record is kept, nothing is pinned. */
  unavailable: number;
}

/** The dialect and the one transaction a preparation runs in. */
export interface Run {
  dialect: Dialect;
  tx: LifecycleTx;
}

/**
 * Prepare the baseline pins in one transaction. `beforeCommit` runs after the last baseline and
 * before the commit, so a test can fail the run at the point where everything is written. A deadlock
 * is not repeated: the boot fails and the next boot prepares again from the start.
 */
export async function prepareBaselines(
  dialect: Dialect,
  beforeCommit?: () => Promise<void>,
): Promise<PreparationResult> {
  return await dialect.transaction("once", async (tx) => {
    const outcomes: Prepared[] = [];
    for (const owner of await candidates(tx)) {
      // oxlint-disable-next-line no-await-in-loop -- one owner at a time, in lock order: a failure must stop the rest before the rollback
      const outcome = await prepareOwner({ dialect, tx }, owner);
      if (outcome) outcomes.push(outcome);
    }
    await beforeCommit?.();
    return tally(outcomes);
  });
}

/** Baselines with provenance plus owners that hold a baseline pin, in the order the fenced writers lock. */
async function candidates(tx: LifecycleTx): Promise<BuildReferenceOwner[]> {
  const rows = await tx.query(sql`SELECT project_id, id FROM baselines
    WHERE source_build_id IS NOT NULL OR snapshot_id IS NOT NULL
    UNION SELECT project_id, owner_id AS id FROM build_references WHERE owner_type = 'baseline'`);
  const owners = rows.map((row) =>
    ownerOf({ projectId: String(row["project_id"]), id: String(row["id"]) }),
  );
  return inLockOrder(owners, (owner) => owner);
}

function ownerOf({ projectId, id }: Pick<Baseline, "projectId" | "id">): BuildReferenceOwner {
  return { projectId, type: "baseline", id };
}

/** Count the outcomes of a run. */
export function tally(outcomes: readonly Prepared[]): PreparationResult {
  const count = (kind: Prepared): number => outcomes.filter((outcome) => outcome === kind).length;
  return {
    protected: count("protected"),
    unknown: count("unknown"),
    unavailable: count("unavailable"),
  };
}

/** Lock the owner's fence, then prepare its baseline; an owner without provenance loses its pins. */
async function prepareOwner(run: Run, owner: BuildReferenceOwner): Promise<Prepared | null> {
  const { dialect, tx } = run;
  await dialect.lockFence(tx, owner);
  // Read after the fence is held, so this sees what a writer committed before it.
  const baseline = (await tx.store.get(dialect.tables.baselines, owner.id)) as Baseline | null;
  if (baseline && (baseline.sourceBuildId || baseline.snapshotId)) {
    return await prepareBaseline(run, baseline);
  }
  // The baseline is gone or records neither a source nor a snapshot: the unfenced path (retention
  // off or not yet existing) could clear it or delete it without releasing its pin.
  await releasePins(run, owner);
  return null;
}

/** Drop the owner's pins and advance its fence; an owner without one is left as it is. */
export async function releasePins({ dialect, tx }: Run, owner: BuildReferenceOwner): Promise<void> {
  if (await releaseReferences(tx, owner)) await dialect.advance(tx, owner);
}

/** Pin the proven source of a baseline whose owner nobody else can write until the transaction ends. */
export async function prepareBaseline(run: Run, baseline: Baseline): Promise<Prepared> {
  const { tx } = run;
  const recorded = baseline.sourceBuildId;
  if (recorded && !(await recordedSourcePresent(tx, baseline, recorded))) {
    // The record stays (it is verified history), but nothing may pin a build for it.
    await releasePins(run, ownerOf(baseline));
    return "unavailable";
  }
  return await pinProvenSource(run, baseline);
}

async function pinProvenSource(run: Run, baseline: Baseline): Promise<Prepared> {
  const source = await provenSource(run, baseline);
  if (!source) {
    await setPreparedSource(run, baseline, null);
    return "unknown";
  }
  await pinAvailableSource(run, baseline, source.id);
  await setPreparedSource(run, baseline, source.id);
  return "protected";
}

/** The build that provably rendered the baseline's image, or null when its history is incomplete. */
async function provenSource({ dialect, tx }: Run, baseline: Baseline): Promise<Build | null> {
  const { baselines, builds, snapshots } = dialect.tables;
  return await resolveBaselineOrigin(baseline, {
    baseline: async (key) => (await tx.store.get(baselines, key)) as Baseline | null,
    snapshot: async (key) => (await tx.store.get(snapshots, key)) as Snapshot | null,
    build: async (key) => (await tx.store.get(builds, key)) as Build | null,
  });
}

/**
 * Whether the build a baseline records as its source still has a row. A row in another project is
 * an integrity problem, not a missing build: the record is neither kept nor cleared.
 */
async function recordedSourcePresent(
  tx: LifecycleTx,
  baseline: Baseline,
  buildId: string,
): Promise<boolean> {
  const rows = await tx.query(sql`SELECT project_id FROM builds WHERE id = ${buildId}`);
  if (rows.length === 0) return false;
  if (rows[0]?.["project_id"] !== baseline.projectId) {
    throw new BaselineSourceIntegrityError(baseline.id, buildId, "other-project");
  }
  return true;
}

async function setPreparedSource(
  { dialect, tx }: Run,
  baseline: Baseline,
  source: string | null,
): Promise<void> {
  const removed = source === null && (await releaseReferences(tx, ownerOf(baseline)));
  if ((baseline.sourceBuildId ?? null) === source && !removed) return;
  await tx.run(sql`UPDATE baselines SET source_build_id = ${source} WHERE id = ${baseline.id}`);
  await dialect.advance(tx, ownerOf(baseline));
}

/**
 * Pin `buildId` for the baseline, replacing a pin on any other build. The build row is share-locked,
 * which conflicts with a deletion claim's exclusive lock, so a tombstone cannot slip in after the
 * check; a tombstoned build is never pinned.
 */
async function pinAvailableSource(
  { dialect, tx }: Run,
  baseline: Baseline,
  buildId: string,
): Promise<void> {
  const owner = ownerOf(baseline);
  const rows = await tx.query(sql`SELECT retention_state FROM builds
    WHERE id = ${buildId} AND project_id = ${baseline.projectId} ${dialect.forShare}`);
  if (rows[0]?.["retention_state"] !== "available") {
    throw new BaselineSourceIntegrityError(baseline.id, buildId, "tombstoned");
  }
  const removed = await tx.remove(
    sql`DELETE FROM build_references WHERE ${ownedBy(owner)} AND build_id <> ${buildId}`,
  );
  const added = await dialect.addReference(tx, owner, buildId);
  if (added || removed > 0) await dialect.advance(tx, owner);
}
