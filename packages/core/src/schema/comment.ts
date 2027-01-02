import type { InferRow } from "../db/define-table.ts";
import type { comments } from "../db/tables/snapshot.ts";
/** A project member a comment mentions: their id, and the `@handle` text as typed. */
export interface CommentMention {
  userId: string;
  handle: string;
}

/** A comment row. */
export interface Comment extends InferRow<typeof comments> {}
