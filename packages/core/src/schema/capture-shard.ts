import type { InferRow } from "../db/define-table.ts";
import type { captureShards } from "../db/tables/capture.ts";
/** What a row of `capture_shards` is: a stage of a sharded capture, or the claim that finalizes it. */
export type CaptureShardKind = "plan" | "render" | "finalize";

/** Lifecycle of one shard row. */
export type CaptureShardStatus = "pending" | "running" | "done" | "failed";

/**
 * One row per stage of a sharded capture: the `plan` (ordinal 0) records the build-level plan, each
 * `render` shard (ordinal 1..n) is a slice of stories, and a `finalize` row (ordinal 0) is the
 * claim that makes exactly one worker finish the build. `(buildId, kind, ordinal)` is unique, so
 * inserting a row is an atomic claim on every database.
 */
export interface CaptureShard extends InferRow<typeof captureShards> {}
