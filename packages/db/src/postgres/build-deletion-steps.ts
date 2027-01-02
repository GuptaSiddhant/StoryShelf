/** Durable progress of a claimed build's cleanup (ADR 0039 decision 2), under the build's row lock. */
import type { DeletingBuild, DeletionStepResult, TxStore } from "@storyshelf/core/adapter/database";
import { sql } from "drizzle-orm";
import {
  inTransaction,
  isoOf,
  textRows,
  type LifecycleDatabase,
  type LifecycleTx,
} from "./lifecycle-transaction.ts";

/** What {@link deletionState} reads: the tombstone and the recorded steps. */
interface State {
  contentReleased: boolean;
  storageDeleted: boolean;
}

/** Builds of the project that are `deleting`, in the order they were claimed. */
export async function listDeleting(
  db: LifecycleDatabase,
  projectId: string,
): Promise<DeletingBuild[]> {
  return await inTransaction(db, async ({ query }) => {
    const rows = await query(sql`SELECT b.id, d.content_released_at, d.storage_deleted_at
      FROM builds b LEFT JOIN build_deletions d ON d.build_id = b.id
      WHERE b.project_id = ${projectId} AND b.retention_state = 'deleting'
      ORDER BY COALESCE(d.created_at, b.updated_at), b.id`);
    return rows.map((row) => ({
      projectId,
      buildId: String(row["id"]),
      contentReleased: isoOf(row["content_released_at"]) !== null,
      storageDeleted: isoOf(row["storage_deleted_at"]) !== null,
    }));
  });
}

/** Release each distinct hash once and mark the step, or report why it did not apply. */
export async function releaseBuildContent(
  db: LifecycleDatabase,
  projectId: string,
  buildId: string,
  hashes: readonly string[],
): Promise<DeletionStepResult> {
  return await inTransaction(db, async (tx) => {
    const state = await deletionState(tx, projectId, buildId);
    if (state === null) return "not-deleting";
    if (state.contentReleased) return "already-done";
    const now = new Date().toISOString();
    await tx.query(sql`INSERT INTO build_deletions (build_id, project_id, created_at, updated_at)
      VALUES (${buildId}, ${projectId}, ${now}::timestamptz, ${now}::timestamptz)
      ON CONFLICT DO NOTHING`);
    await tx.query(sql`INSERT INTO build_content_releases (build_id, content_hash, released_at)
      SELECT ${buildId}, h, ${now}::timestamptz FROM ${textRows([...new Set(hashes)])} AS h
      ON CONFLICT DO NOTHING`);
    // Every use the build holds, whatever its manifest lists; the blob stays for the grace period.
    await tx.query(sql`UPDATE content_uses SET released_at = ${now}::timestamptz
      WHERE build_id = ${buildId} AND released_at IS NULL`);
    await tx.query(sql`UPDATE build_deletions
      SET content_released_at = ${now}::timestamptz, updated_at = ${now}::timestamptz
      WHERE build_id = ${buildId}`);
    return "done";
  });
}

/** Record that storage is deleted; the build must have released its content first. */
export async function markStorageDeleted(
  db: LifecycleDatabase,
  projectId: string,
  buildId: string,
): Promise<DeletionStepResult> {
  return await inTransaction(db, async (tx) => {
    const state = await deletionState(tx, projectId, buildId);
    if (state === null) return "not-deleting";
    if (!state.contentReleased) return "out-of-order";
    if (state.storageDeleted) return "already-done";
    const now = new Date().toISOString();
    await tx.query(sql`UPDATE build_deletions
      SET storage_deleted_at = ${now}::timestamptz, updated_at = ${now}::timestamptz
      WHERE build_id = ${buildId}`);
    return "done";
  });
}

/** Remove the build's rows and its progress records in one transaction. */
export async function completeDeletion<T>(
  db: LifecycleDatabase,
  projectId: string,
  buildId: string,
  removeRows: (tx: TxStore) => Promise<T>,
): Promise<{ result: T } | "not-deleting" | "out-of-order"> {
  return await inTransaction(db, async (tx) => {
    const state = await deletionState(tx, projectId, buildId);
    if (state === null) return "not-deleting";
    if (!state.storageDeleted) return "out-of-order";
    // The progress rows go with the build (ON DELETE CASCADE); a write that leaves it keeps them.
    return { result: await removeRows(tx.store) };
  });
}

/**
 * The recorded steps of a `deleting` build of the project, or null when it is not one. The build
 * row stays locked until the transaction ends, so two cleaners take their steps one after another.
 *
 * Two statements, never one join locking only the build: the unlocked side of such a join is read
 * from the statement's start, before the wait for the lock, and would miss the step the previous
 * holder committed. The second statement sees it because {@link inTransaction} runs at READ
 * COMMITTED, where every statement takes a new snapshot.
 */
async function deletionState(
  tx: LifecycleTx,
  projectId: string,
  buildId: string,
): Promise<State | null> {
  const build = await tx.query(sql`SELECT retention_state FROM builds
    WHERE project_id = ${projectId} AND id = ${buildId} FOR UPDATE`);
  if (build[0]?.["retention_state"] !== "deleting") return null;
  const steps = await tx.query(sql`SELECT content_released_at, storage_deleted_at
    FROM build_deletions WHERE build_id = ${buildId}`);
  return {
    contentReleased: isoOf(steps[0]?.["content_released_at"]) !== null,
    storageDeleted: isoOf(steps[0]?.["storage_deleted_at"]) !== null,
  };
}
