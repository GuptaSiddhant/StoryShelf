import type { InferRow } from "../db/define-table.ts";
import type { schemaMeta } from "../db/tables/settings.ts";
/**
 * Row type of `schema_meta`: one row recording the release that last migrated the database
 * (ADR 0053, decision 2). Boot compares it with the running release before migrating.
 */

/** The single `schema_meta` row; `id` is always {@link SCHEMA_META_ID}. */
export interface SchemaMeta extends InferRow<typeof schemaMeta> {}

/** Primary key of the one `schema_meta` row. */
export const SCHEMA_META_ID = "schema";
