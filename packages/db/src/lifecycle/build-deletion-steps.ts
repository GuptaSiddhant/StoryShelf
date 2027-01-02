/** Durable progress of a claimed build's cleanup (ADR 0039 decision 2), under the build's row lock. */
import type { DeletingBuild, DeletionStepResult, TxStore } from "@storyshelf/core/adapter/database";
import { sql } from "drizzle-orm";
import type { Dialect, LifecycleTx, Row } from "./dialect.ts";

/** Which steps of a deletion are recorded. */
type Steps = Pick<DeletingBuild, "contentReleased" | "storageDeleted">;

/** The recorded steps of a `build_deletions` row, or none when the build has no row yet. */
function stepsOf(row: Row | undefined): Steps {
  return {
    contentReleased: (row?.["content_released_at"] ?? null) !== null,
    storageDeleted: (row?.["storage_deleted_at"] ?? null) !== null,
  };
}

/** Builds of the project that are `deleting`, in the order they were claimed. */
export async function listDeleting(dialect: Dialect, projectId: string): Promise<DeletingBuild[]> {
  return await dialect.transaction("repeatable", async (tx) => {
    const rows = await tx.query(sql`SELECT b.id, d.content_released_at, d.storage_deleted_at
      FROM builds b LEFT JOIN build_deletions d ON d.build_id = b.id
      WHERE b.project_id = ${projectId} AND b.retention_state = 'deleting'
      ORDER BY COALESCE(d.created_at, b.updated_at), b.id`);
    return rows.map((row) => {
      const { contentReleased, storageDeleted } = stepsOf(row);
      return { projectId, buildId: String(row["id"]), contentReleased, storageDeleted };
    });
  });
}

/** Release each distinct hash once and mark the step, or report why it did not apply. */
export async function releaseBuildContent(
  dialect: Dialect,
  projectId: string,
  buildId: string,
  hashes: readonly string[],
): Promise<DeletionStepResult> {
  return await dialect.transaction("repeatable", async (tx) => {
    const steps = await deletionSteps(dialect, tx, projectId, buildId);
    if (steps === null) return "not-deleting";
    if (steps.contentReleased) return "already-done";
    const iso = new Date().toISOString();
    const now = dialect.instant(iso);
    await tx.run(sql`INSERT INTO build_deletions (build_id, project_id, created_at, updated_at)
      VALUES (${buildId}, ${projectId}, ${now}, ${now}) ${dialect.ignoreDuplicate("build_id")}`);
    await dialect.recordReleases(tx, buildId, [...new Set(hashes)], iso);
    // Every use the build holds, whatever its manifest lists; the blob stays for the grace period.
    await tx.run(sql`UPDATE content_uses SET released_at = ${now}
      WHERE build_id = ${buildId} AND released_at IS NULL`);
    await tx.run(sql`UPDATE build_deletions SET content_released_at = ${now}, updated_at = ${now}
      WHERE build_id = ${buildId}`);
    return "done";
  });
}

/** Record that storage is deleted; the build must have released its content first. */
export async function markStorageDeleted(
  dialect: Dialect,
  projectId: string,
  buildId: string,
): Promise<DeletionStepResult> {
  return await dialect.transaction("repeatable", async (tx) => {
    const steps = await deletionSteps(dialect, tx, projectId, buildId);
    if (steps === null) return "not-deleting";
    if (!steps.contentReleased) return "out-of-order";
    if (steps.storageDeleted) return "already-done";
    const now = dialect.instant(new Date().toISOString());
    await tx.run(sql`UPDATE build_deletions SET storage_deleted_at = ${now}, updated_at = ${now}
      WHERE build_id = ${buildId}`);
    return "done";
  });
}

/** Remove the build's rows and its progress records in one transaction. */
export async function completeDeletion<T>(
  dialect: Dialect,
  projectId: string,
  buildId: string,
  removeRows: (tx: TxStore) => Promise<T>,
): Promise<{ result: T } | "not-deleting" | "out-of-order"> {
  return await dialect.transaction("once", async (tx) => {
    const steps = await deletionSteps(dialect, tx, projectId, buildId);
    if (steps === null) return "not-deleting";
    if (!steps.storageDeleted) return "out-of-order";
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
 * holder committed. The second statement sees it because every dialect's transaction gives each
 * statement a new snapshot (READ COMMITTED; SQLite has one writer), see `LifecycleTx`.
 */
async function deletionSteps(
  dialect: Dialect,
  tx: LifecycleTx,
  projectId: string,
  buildId: string,
): Promise<Steps | null> {
  const build = await tx.query(sql`SELECT retention_state FROM builds
    WHERE project_id = ${projectId} AND id = ${buildId} ${dialect.forUpdate}`);
  if (build[0]?.["retention_state"] !== "deleting") return null;
  const rows = await tx.query(sql`SELECT content_released_at, storage_deleted_at
    FROM build_deletions WHERE build_id = ${buildId}`);
  return stepsOf(rows[0]);
}
