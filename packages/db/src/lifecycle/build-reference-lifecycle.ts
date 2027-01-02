/**
 * The build retention lifecycle (ADR 0039), written once for every SQL dialect.
 *
 * Locks are always taken in one order, owners by key (the fence), then builds by project, then id, so
 * two connections cannot deadlock on them. A referenced build is locked shared and a build being
 * tombstoned exclusively, so an admission and a deletion claim of one build cannot both win.
 */
import {
  ReferenceGenerationConflict,
  type BuildReferenceLifecycle,
  type BuildReferenceOwner,
  type FencedBuildReferenceChange,
  type TxStore,
} from "@storyshelf/core/adapter/database";
import { sql } from "drizzle-orm";
import {
  completeDeletion,
  listDeleting,
  markStorageDeleted,
  releaseBuildContent,
} from "./build-deletion-steps.ts";
import {
  abandonContentClaim,
  contentUsage,
  finishContentCollection,
  holdsContentClaim,
} from "./content-claims.ts";
import type { Dialect, LifecycleTx } from "./dialect.ts";
import { inLockOrder, ownedBy, ownerKey, valueList } from "./references.ts";

type Change = FencedBuildReferenceChange & { ids: string[] };

/** The lifecycle over a dialect; each operation opens its own transaction. */
export function lifecycleOver(dialect: Dialect): BuildReferenceLifecycle {
  return {
    referenceGeneration: async (owner) => await referenceGeneration(dialect, owner),
    replaceManyFencedReferences: async (changes, writeDomain) =>
      await replaceManyFencedReferences(dialect, changes, writeDomain),
    replaceFencedReferences: async (owner, generation, ids, writeDomain) => {
      const changes = [{ owner, expectedGeneration: generation, buildIds: ids }];
      const updated = await replaceManyFencedReferences(dialect, changes, writeDomain);
      return { result: updated.result, generation: generation + 1 };
    },
    claimDeletion: async (projectId, buildId) => await claimDeletion(dialect, projectId, buildId),
    listDeleting: async (projectId) => await listDeleting(dialect, projectId),
    releaseBuildContent: async (projectId, buildId, hashes) =>
      await releaseBuildContent(dialect, projectId, buildId, hashes),
    markStorageDeleted: async (projectId, buildId) =>
      await markStorageDeleted(dialect, projectId, buildId),
    completeDeletion: async (projectId, buildId, removeRows) =>
      await completeDeletion(dialect, projectId, buildId, removeRows),
    ...dialect.content,
    contentUsage: async (projectId) => await contentUsage(dialect, projectId),
    holdsContentClaim: async (hash, token) => await holdsContentClaim(dialect, hash, token),
    abandonContentClaim: async (hash, token) => {
      await abandonContentClaim(dialect, hash, token);
    },
    finishContentCollection: async (hash, token) => {
      await finishContentCollection(dialect, hash, token);
    },
  };
}

async function referenceGeneration(dialect: Dialect, owner: BuildReferenceOwner): Promise<number> {
  return await dialect.transaction("repeatable", async (tx) => {
    const rows = await tx.query(
      sql`SELECT generation FROM build_reference_generations WHERE ${ownedBy(owner)}`,
    );
    return Number(rows[0]?.["generation"] ?? 0);
  });
}

/** Fence every owner, run the domain write, then replace the references and advance the fences. */
async function replaceManyFencedReferences<T>(
  dialect: Dialect,
  changes: readonly FencedBuildReferenceChange[],
  writeDomain: (tx: TxStore) => Promise<T>,
): Promise<{ result: T; generations: number[] }> {
  validateFencedChanges(changes);
  const normalized = changes.map((change) => ({
    ...change,
    ids: [...new Set(change.buildIds)].toSorted(),
  }));
  return await dialect.transaction("once", async (tx) => {
    for (const change of inLockOrder(normalized, ({ owner }) => owner)) {
      // oxlint-disable-next-line no-await-in-loop -- locks are taken one at a time, in key order
      await fence(dialect, tx, change);
    }
    await lockAvailable(dialect, tx, normalized);
    const result = await writeDomain(tx.store);
    for (const change of normalized) {
      // oxlint-disable-next-line no-await-in-loop -- each owner's rows are replaced in turn
      await saveReferences(dialect, tx, change);
    }
    return { result, generations: normalized.map((change) => change.expectedGeneration + 1) };
  });
}

function validateFencedChanges(changes: readonly FencedBuildReferenceChange[]): void {
  const keys = changes.map(({ owner }) => ownerKey(owner));
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate reference owner");
  for (const { expectedGeneration } of changes) {
    const valid = Number.isSafeInteger(expectedGeneration) && expectedGeneration >= 0;
    if (!valid || expectedGeneration >= Number.MAX_SAFE_INTEGER)
      throw new Error("Invalid reference generation");
  }
}

/** Lock the owner's fence and reject a stale expectation. */
async function fence(
  dialect: Dialect,
  tx: LifecycleTx,
  { owner, expectedGeneration }: Change,
): Promise<void> {
  if ((await dialect.lockFence(tx, owner)) !== expectedGeneration)
    throw new ReferenceGenerationConflict("Stale reference generation");
}

/** Share-lock every referenced build, in project and id order, and require each to be `available`. */
async function lockAvailable(
  dialect: Dialect,
  tx: LifecycleTx,
  changes: readonly Change[],
): Promise<void> {
  const byProject = Map.groupBy(changes, ({ owner }) => owner.projectId);
  for (const projectId of [...byProject.keys()].toSorted()) {
    const ids = [...new Set((byProject.get(projectId) ?? []).flatMap((change) => change.ids))];
    if (ids.length === 0) continue;
    // oxlint-disable-next-line no-await-in-loop -- one project's builds at a time, in project order
    const rows = await tx.query(sql`SELECT id, retention_state FROM builds
      WHERE project_id = ${projectId} AND id IN (${valueList(ids.toSorted())})
      ORDER BY id ${dialect.forShare}`);
    const available = rows.filter((row) => row["retention_state"] === "available");
    if (available.length !== ids.length) throw new Error("Referenced build is unavailable");
  }
}

async function saveReferences(
  dialect: Dialect,
  tx: LifecycleTx,
  { owner, ids }: Change,
): Promise<void> {
  await tx.run(sql`DELETE FROM build_references WHERE ${ownedBy(owner)}`);
  if (ids.length > 0) {
    const rows = ids.map((id) => sql`(${valueList([owner.projectId, owner.type, owner.id, id])})`);
    await tx.run(sql`INSERT INTO build_references (project_id, owner_type, owner_id, build_id)
      VALUES ${sql.join(rows, sql`, `)}`);
  }
  await dialect.advance(tx, owner);
}

/** Tombstone the build under its row lock, unless a reference protects it. */
async function claimDeletion(
  dialect: Dialect,
  projectId: string,
  buildId: string,
): Promise<"claimed" | "protected" | "deleting" | "missing"> {
  return await dialect.transaction("repeatable", async (tx) => {
    const build = await tx.query(sql`SELECT retention_state FROM builds
      WHERE project_id = ${projectId} AND id = ${buildId} ${dialect.forUpdate}`);
    if (build.length === 0) return "missing";
    if (build[0]?.["retention_state"] !== "available") return "deleting";
    // Read after the lock: an admission that held the build has committed its reference by now.
    const references = await tx.query(
      sql`SELECT 1 FROM build_references WHERE build_id = ${buildId} LIMIT 1`,
    );
    if (references.length > 0) return "protected";
    await tx.run(sql`UPDATE builds SET retention_state = 'deleting'
      WHERE project_id = ${projectId} AND id = ${buildId}`);
    return "claimed";
  });
}
