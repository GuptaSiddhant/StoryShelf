import type { InferRow } from "../db/define-table.ts";
import type { builds } from "../db/tables/build.ts";

/**
 * How the project's git host answered a build's claim to be on the default branch (ADR 0009,
 * amendment 2026-11-13): `verified` (the commit is on the branch), `refused` (the host says it is
 * not), `unreachable` (the host could not answer; fails closed like `refused`) or `unverified` (no
 * git channel can check it).
 */
export type BranchVerification = "verified" | "unverified" | "refused" | "unreachable";

/**
 * Where a build is in retention (ADR 0039): `deleting` is irreversible, and its storage goes after
 * the tombstone commits.
 */
export type RetentionState = "available" | "deleting";

/** A build row. */
export interface Build extends InferRow<typeof builds> {}
