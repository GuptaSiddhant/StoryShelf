/**
 * What a collector asks and does about one hash it claimed, and what live content weighs (ADR 0039).
 * Each is one statement, guarded by the claim's token, so it needs no lock. Taking a claim, and
 * recording a use against one, are each dialect's own (`Dialect.content`).
 */
import type { ContentUsage } from "@storyshelf/core/adapter/database";
import { sql } from "drizzle-orm";
import type { Dialect } from "./dialect.ts";

/** Whether the token still holds the hash's claim and no use of it is unreleased. */
export async function holdsContentClaim(
  dialect: Dialect,
  hash: string,
  token: string,
): Promise<boolean> {
  return await dialect.transaction("repeatable", async (tx) => {
    const rows = await tx.query(sql`SELECT
        COUNT(CASE WHEN claim_token = ${token} THEN 1 END) AS held,
        COUNT(CASE WHEN released_at IS NULL THEN 1 END) AS open_n
      FROM content_uses WHERE content_hash = ${hash}`);
    return Number(rows[0]?.["held"]) > 0 && Number(rows[0]?.["open_n"]) === 0;
  });
}

/** Clear the claim of a hash if the token holds it; its uses stay released. */
export async function abandonContentClaim(
  dialect: Dialect,
  hash: string,
  token: string,
): Promise<void> {
  await dialect.transaction("repeatable", async (tx) => {
    await tx.run(sql`UPDATE content_uses SET collecting_at = NULL, claim_token = NULL
      WHERE content_hash = ${hash} AND claim_token = ${token}`);
  });
}

/** Drop the rows of a collected hash, if the token still holds its claim. */
export async function finishContentCollection(
  dialect: Dialect,
  hash: string,
  token: string,
): Promise<void> {
  await dialect.transaction("repeatable", async (tx) => {
    await tx.run(
      sql`DELETE FROM content_uses WHERE content_hash = ${hash} AND claim_token = ${token}`,
    );
  });
}

/**
 * What the project's live content weighs (see the capability): one row per distinct hash with an
 * unreleased use, its size the largest recorded for it (the same blob has one size; a null never
 * wins over a recorded one). Sums come back as text on some drivers, so each is read as a number.
 */
export async function contentUsage(dialect: Dialect, projectId: string): Promise<ContentUsage> {
  return await dialect.transaction("repeatable", async (tx) => {
    const [row] = await tx.query(sql`SELECT
        COALESCE(SUM(size), 0) AS bytes, COUNT(size) AS blobs, COUNT(*) - COUNT(size) AS unsized
      FROM (
        SELECT content_hash, MAX(size_bytes) AS size FROM content_uses
        WHERE project_id = ${projectId} AND released_at IS NULL GROUP BY content_hash
      ) AS live`);
    return {
      bytes: Number(row?.["bytes"] ?? 0),
      blobs: Number(row?.["blobs"] ?? 0),
      unsized: Number(row?.["unsized"] ?? 0),
    };
  });
}
