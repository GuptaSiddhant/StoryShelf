/**
 * The SQLite DDL every boot runs before the additive migrations: the tables generated from core's
 * neutral definitions, then the hand-written auth engine tables. Every statement is idempotent.
 */
import { AUTH_DDL } from "./auth-ddl.ts";
import { GENERATED_DDL } from "./generated-ddl.ts";

/** Every StoryShelf table, and every index an older database can take before its columns are added. */
export const DDL = `${GENERATED_DDL}${AUTH_DDL}`;

/**
 * Indexes that must be created after `ensureColumns` (they reference columns
 * older volumes only gain then, or can fail on legacy duplicates). Runs the
 * browser-aware identity swap — rows default to `chromium` — plus the story-file
 * lookup index and the one-mapping-per-file unique index. Idempotent; a step
 * that fails (e.g. duplicate mappings from before the unique index) is skipped, not fatal.
 */
export const IDENTITY_STATEMENTS: string[] = [
  "DROP INDEX IF EXISTS snapshots_build_story_viewport_idx",
  "DROP INDEX IF EXISTS baselines_project_story_viewport_branch_idx",
  "CREATE UNIQUE INDEX IF NOT EXISTS snapshots_build_story_mode_browser_idx ON snapshots (build_id, story_id, viewport_name, browser)",
  "CREATE UNIQUE INDEX IF NOT EXISTS baselines_project_story_mode_browser_branch_idx ON baselines (project_id, story_id, viewport_name, browser, branch)",
  "CREATE INDEX IF NOT EXISTS snapshots_project_import_path_idx ON snapshots (project_id, story_import_path)",
  // The earlier-verdict lookup (#1465): the latest snapshot of one story, mode and target.
  "CREATE INDEX IF NOT EXISTS snapshots_project_story_mode_idx ON snapshots (project_id, story_id, viewport_name, browser)",
  "CREATE UNIQUE INDEX IF NOT EXISTS design_links_project_import_path_idx ON design_links (project_id, import_path)",
  // Single-flight job kinds (ADR 0040): at most one non-terminal job per active_key; NULLs never collide.
  "CREATE UNIQUE INDEX IF NOT EXISTS capture_jobs_active_key_idx ON capture_jobs (active_key)",
  // Skipped builds (ADR 0044): the lookup of the builds skipped from one source; after the column exists.
  "CREATE INDEX IF NOT EXISTS builds_skipped_from_idx ON builds (skipped_from_build_id)",
  // One build per (project, idempotency key); NULLs never collide (ADR 0044). The column is new in this release.
  "CREATE UNIQUE INDEX IF NOT EXISTS builds_project_idempotency_idx ON builds (project_id, idempotency_key)",
  // Pre-adapter Figma tables, replaced by design_nodes / design_credentials (no data is carried over).
  "DROP TABLE IF EXISTS figma_nodes",
  "DROP TABLE IF EXISTS design_tokens",
  // Replaced by content_uses (ADR 0039); its per-hash counters cannot become per-build uses.
  "DROP TABLE IF EXISTS content_refs",
];

const CONSTRAINT_PREFIX = /^(?:PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)\s/iu;
const TABLE_BLOCK = /CREATE TABLE IF NOT EXISTS\s+(?<table>\w+)\s*\((?<body>[\s\S]*?)\n\);/gu;

/**
 * Parse the `CREATE TABLE` statements in a DDL string into a map of table name
 * → column definition fragments (e.g. `name TEXT NOT NULL`). Table-level
 * constraints are skipped; every StoryShelf column is declared inline.
 */
export function tableColumns(ddl: string): Map<string, string[]> {
  const tables = new Map<string, string[]>();
  for (const match of ddl.matchAll(TABLE_BLOCK)) {
    const columns = (match.groups?.["body"] ?? "")
      .split("\n")
      .map((line) => line.trim().replace(/,$/u, ""))
      .filter((line) => line !== "" && !CONSTRAINT_PREFIX.test(line));
    const table = match.groups?.["table"];
    if (table) {
      tables.set(table, columns);
    }
  }
  return tables;
}
