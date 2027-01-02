import type { InferRow } from "../db/define-table.ts";
import type { buildReviews } from "../db/tables/build-content.ts";
/**
 * Row type of `build_reviews` (ADR 0013, decision 3): one row per verdict a reviewer gives a
 * build. A reviewer's latest row is their verdict; rewriting inserts a new row.
 */

/** One verdict on one build. */
export interface BuildReview extends InferRow<typeof buildReviews> {}
