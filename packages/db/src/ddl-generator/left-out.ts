/**
 * Indexes the neutral tables declare that the boot DDL leaves out. Boot runs the DDL before the
 * additive `ALTER`s, and an index on a column an older database lacks fails the boot, so those stay
 * where they run today. `upgrade-order.test.ts` fails when an index that needs to be here is not.
 */
import type { Dialect } from "./render.ts";

/** Everywhere: on a column added by an `ALTER`, or unique over rows that may already repeat the key. */
const AFTER_COLUMNS_EVERYWHERE = [
  "baselines_project_story_mode_browser_branch_idx",
  "builds_project_idempotency_idx",
  "builds_skipped_from_idx",
  "capture_jobs_active_key_idx",
  "design_links_project_import_path_idx",
  "snapshots_build_story_mode_browser_idx",
  "snapshots_project_story_mode_idx",
];

/** Created after the `ALTER`s: `boot-ddl.ts` (SQLite), `migrate.ts` (Postgres, MySQL). */
export const AFTER_COLUMNS: Record<Dialect, readonly string[]> = {
  sqlite: [...AFTER_COLUMNS_EVERYWHERE, "snapshots_project_import_path_idx"],
  postgres: AFTER_COLUMNS_EVERYWHERE,
  mysql: AFTER_COLUMNS_EVERYWHERE,
};

/**
 * Declared by the neutral table, created in no database of this dialect. Generating the DDL changes
 * no schema; adding the index is a change of its own (ADR 0053 expand step), and `DIFFERENCES` in
 * the dialect's `table-factory.test.ts` records it until then.
 */
export const NOT_CREATED: Record<Dialect, readonly string[]> = {
  sqlite: [],
  postgres: ["user_invite_tokens_user_id_idx"],
  mysql: ["user_invite_tokens_user_id_idx"],
};
