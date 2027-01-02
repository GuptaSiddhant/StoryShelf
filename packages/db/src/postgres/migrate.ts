/**
 * Shared Postgres migrations for every `db-postgres` preset.
 *
 * The DDL plus idempotent follow-up ALTERs run through a minimal row-query
 * runner so all drivers (`postgres.js`, `node-postgres`, Neon, …) share one
 * migration path instead of drifting per preset.
 */
import {
  duplicateGroupsSql,
  gatedMigration,
  sqlSchemaLevelStore,
  logSkippedIndex,
  parseUniqueIndex,
} from "@storyshelf/core/adapter/database";
import type { Logger } from "@storyshelf/core/logger";
import { DDL } from "./boot-ddl.ts";
import { assertReviewSchema } from "./review-schema-check.ts";

/** Minimal row-query surface a migration runner needs. */
export type MigrationRunner = (sql: string) => Promise<unknown[]>;

const STORYBOOK_META_ALTER = "ALTER TABLE projects ADD COLUMN IF NOT EXISTS storybook_meta TEXT";
const EXECUTE_PLAY_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS execute_play BOOLEAN NOT NULL DEFAULT false";
const PLAY_TIMEOUT_MS_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS play_timeout_ms INTEGER NOT NULL DEFAULT 10000";
const RUN_A11Y_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS run_a11y BOOLEAN NOT NULL DEFAULT true";
const RUN_A11Y_DEFAULT_ALTER = "ALTER TABLE projects ALTER COLUMN run_a11y SET DEFAULT true";
const PROJECT_BROWSER_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS browser TEXT NOT NULL DEFAULT 'chromium'";
const PROJECT_VIEWPORTS_ALTER = "ALTER TABLE projects ADD COLUMN IF NOT EXISTS viewports TEXT";
const PROJECT_AUTOMIGRATE_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS automigrate BOOLEAN NOT NULL DEFAULT false";
const PROJECT_AI_PROFILE_ALTER = "ALTER TABLE projects ADD COLUMN IF NOT EXISTS ai_profile TEXT";
const PROJECT_REVIEW_ENABLED_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS review_enabled BOOLEAN NOT NULL DEFAULT true";
const PROJECT_REVIEW_APPROVALS_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS review_approvals INTEGER NOT NULL DEFAULT 1";
const PROJECT_STORYBOOK_URL_TTL_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS storybook_url_ttl_seconds INTEGER";
const PROJECT_COMPONENT_OWNERS_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS component_owners TEXT";
const SNAPSHOT_INFRA_HASH_ALTER = "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS infra_hash TEXT";
const SNAPSHOT_INHERITED_ALTER =
  "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS inherited BOOLEAN NOT NULL DEFAULT false";
const SNAPSHOT_BASELINE_ID_ALTER =
  "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS baseline_id TEXT";
const SNAPSHOT_BASELINE_VERSION_ALTER =
  "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS baseline_version TEXT";
// Expand step (ADR 0053): nullable, so the previous release keeps working against it.
const CONTENT_USE_SIZE_ALTER =
  "ALTER TABLE content_uses ADD COLUMN IF NOT EXISTS size_bytes BIGINT";
const SNAPSHOT_COMPARISON_IMAGE_ALTER =
  "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS comparison_image_path TEXT";
const SNAPSHOT_COMPARISON_METADATA_ALTER =
  "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS comparison_metadata TEXT";
const SNAPSHOT_SOURCE_BUILD_ALTER =
  "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS source_build_id TEXT";
const BASELINE_SOURCE_BUILD_ALTER =
  "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS source_build_id TEXT";
const SNAPSHOT_ENV_CHANGE_ALTER = "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS env_change TEXT";
const SNAPSHOT_DESIGN_URL_ALTER = "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS design_url TEXT";
const SNAPSHOT_DURATION_ALTER =
  "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS duration_ms INTEGER";
const SNAPSHOT_A11Y_ALTER = "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS a11y_violations TEXT";
const DESIGN_NODE_NOTIFIED_ALTER =
  "ALTER TABLE design_nodes ADD COLUMN IF NOT EXISTS notified_version TEXT";
const DESIGN_LINKS_UNIQUE_INDEX =
  "CREATE UNIQUE INDEX IF NOT EXISTS design_links_project_import_path_idx ON design_links (project_id, import_path)";
// Expand step (ADR 0053): widens INTEGER to BIGINT, which rewrites the table under an exclusive lock.
const REFERENCE_GENERATION_TYPE_QUERY =
  "SELECT data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'build_reference_generations' AND column_name = 'generation'";
const REFERENCE_GENERATION_WIDEN =
  "ALTER TABLE build_reference_generations ALTER COLUMN generation TYPE BIGINT";
/** Pre-adapter Figma tables (replaced by design_nodes / design_credentials; no data is carried over). */
const LEGACY_DESIGN_DROPS = [
  "DROP TABLE IF EXISTS figma_nodes",
  "DROP TABLE IF EXISTS design_tokens",
  // Replaced by content_uses (ADR 0039); its per-hash counters cannot become per-build uses.
  "DROP TABLE IF EXISTS content_refs",
];
const BASELINE_FINGERPRINT_ALTER =
  "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS fingerprint TEXT";
const BASELINE_INFRA_HASH_ALTER = "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS infra_hash TEXT";
/** Expand step (ADR 0053): nullable, the one previous image kept across an environment migration. */
const BASELINE_PREVIOUS_ALTERS = [
  "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS previous_screenshot_path TEXT",
  "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS previous_fingerprint TEXT",
  "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS previous_snapshot_id TEXT",
  "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS previous_source_build_id TEXT",
  "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS environment_migrated_at TIMESTAMPTZ",
];
const BUILD_AFFECTED_ONLY_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS affected_only BOOLEAN NOT NULL DEFAULT true";
/** Build retention (ADR 0039): `available` until the lifecycle capability tombstones the build. */
const BUILD_RETENTION_STATE_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS retention_state TEXT NOT NULL DEFAULT 'available'";
const BUILD_BASELINE_SHA_ALTER = "ALTER TABLE builds ADD COLUMN IF NOT EXISTS baseline_sha TEXT";
const BUILD_CHANGED_FILES_ALTER = "ALTER TABLE builds ADD COLUMN IF NOT EXISTS changed_files TEXT";
const BUILD_AFFECTED_PATHS_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS affected_import_paths TEXT";
const BUILD_INHERITED_COUNT_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS inherited_count INTEGER NOT NULL DEFAULT 0";
const BUILD_TEST_RESULTS_ALTER = "ALTER TABLE builds ADD COLUMN IF NOT EXISTS test_results TEXT";
const BUILD_REVIEW_CYCLE_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS review_cycle INTEGER NOT NULL DEFAULT 0";
const BUILD_REVIEW_REQUESTED_CYCLE_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS review_requested_cycle INTEGER";
const BUILD_CAPTURE_JOB_ALTER = "ALTER TABLE builds ADD COLUMN IF NOT EXISTS capture_job_id TEXT";
/** A run in flight when the column was added owns the build it was started for (idempotent). */
const BUILD_CAPTURE_JOB_BACKFILL =
  "UPDATE builds SET capture_job_id = (SELECT j.job_id FROM capture_jobs j WHERE j.entry = 'job' AND j.kind = 'capture' AND j.shard_id IS NULL AND j.cancel_requested_at IS NULL AND j.status IN ('queued', 'running') AND j.build_id = builds.id LIMIT 1) WHERE capture_job_id IS NULL AND status IN ('pending', 'capturing') AND (SELECT COUNT(*) FROM capture_jobs j WHERE j.entry = 'job' AND j.kind = 'capture' AND j.shard_id IS NULL AND j.cancel_requested_at IS NULL AND j.status IN ('queued', 'running') AND j.build_id = builds.id) = 1";
const BUILD_CAPTURE_GENERATION_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS capture_generation INTEGER NOT NULL DEFAULT 0";
/** Skipped builds (ADR 0044): the source a skipped build repeats, and the lookup by it. */
const BUILD_SKIPPED_FROM_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS skipped_from_build_id TEXT";
const BUILD_SKIPPED_FROM_INDEX =
  "CREATE INDEX IF NOT EXISTS builds_skipped_from_idx ON builds (skipped_from_build_id)";
const BUILD_SUPERSEDED_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS superseded_by_build_id TEXT";
const BUILD_IDEMPOTENCY_ALTER = "ALTER TABLE builds ADD COLUMN IF NOT EXISTS idempotency_key TEXT";
const BUILD_MANIFEST_SHA_ALTER = "ALTER TABLE builds ADD COLUMN IF NOT EXISTS manifest_sha256 TEXT";
const PROJECT_CANCEL_SUPERSEDED_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS cancel_superseded BOOLEAN NOT NULL DEFAULT true";
const SNAPSHOT_UNSTABLE_ALTER = "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS unstable BOOLEAN";
const DETECT_UNSTABLE_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS detect_unstable BOOLEAN NOT NULL DEFAULT true";
/** On for every existing project (#910): a default-branch claim needs a git channel's confirmation. */
const REQUIRE_VERIFIED_DEFAULT_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS require_verified_default BOOLEAN NOT NULL DEFAULT true";
const BUILD_BRANCH_VERIFIED_ALTER =
  "ALTER TABLE builds ADD COLUMN IF NOT EXISTS branch_verified TEXT";
const RUN_TESTS_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS run_tests BOOLEAN NOT NULL DEFAULT false";
const SWITCH_STORIES_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS switch_stories BOOLEAN NOT NULL DEFAULT false";
const STRICT_ENVIRONMENT_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS strict_environment BOOLEAN NOT NULL DEFAULT false";
const WEBHOOK_SECRET_ALTER =
  "ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS secret_encrypted TEXT NOT NULL DEFAULT ''";
const WEBHOOK_SECRET_DROP = "ALTER TABLE webhooks DROP COLUMN IF EXISTS secret";
const TOKEN_USER_ALTER =
  "ALTER TABLE tokens ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id) ON DELETE CASCADE";
const MEMBER_SOURCE_ALTER =
  "ALTER TABLE project_members ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual'";
/**
 * Auth columns the SQLite `users` table always had. Without them the Drizzle model cannot store
 * `disabled` (an admin disabling a user fails) or the auth provider and display-name override.
 */
/**
 * Single-flight jobs (ADR 0040): `capture_jobs.active_key` is unique while a job is non-terminal.
 * Without the index two notify jobs for one key could run at once, so a failure must stop the
 * boot (as it must for every migration statement). Every statement is idempotent.
 */
const CAPTURE_JOB_SINGLE_FLIGHT = [
  "ALTER TABLE capture_jobs ADD COLUMN IF NOT EXISTS active_key TEXT",
  "ALTER TABLE capture_jobs ADD COLUMN IF NOT EXISTS rerun_requested_at TIMESTAMPTZ",
  "CREATE UNIQUE INDEX IF NOT EXISTS capture_jobs_active_key_idx ON capture_jobs (active_key)",
];

const USER_AUTH_ALTERS = [
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name_override TEXT",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'oidc'",
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled BOOLEAN NOT NULL DEFAULT false",
];
const COMMENT_STORY_ID_ALTER = "ALTER TABLE comments ADD COLUMN IF NOT EXISTS story_id TEXT";
const SUBSCRIPTION_REVIEW_REQUESTS_ALTER =
  "ALTER TABLE notification_subscriptions ADD COLUMN IF NOT EXISTS review_requests BOOLEAN NOT NULL DEFAULT TRUE";
const COMMENT_MENTIONS_ALTER = "ALTER TABLE comments ADD COLUMN IF NOT EXISTS mentions TEXT";
const COMMENT_KIND_ALTER =
  "ALTER TABLE comments ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'comment'";
const COMMENT_RESOLVED_AT_ALTER =
  "ALTER TABLE comments ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ";
const COMMENT_RESOLVED_BY_ALTER = "ALTER TABLE comments ADD COLUMN IF NOT EXISTS resolved_by TEXT";
const NOTIFICATION_LAST_ERROR_ALTER =
  "ALTER TABLE notification_channels ADD COLUMN IF NOT EXISTS last_error TEXT";
const NOTIFICATION_LAST_ERROR_AT_ALTER =
  "ALTER TABLE notification_channels ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMPTZ";
const NOTIFICATION_LAST_DELIVERED_ALTER =
  "ALTER TABLE notification_channels ADD COLUMN IF NOT EXISTS last_delivered_at TIMESTAMPTZ";
/** A configured git connection has no row, so a link to one cannot reference `git_connections` (#1543). */
const GIT_LINK_CONNECTION_FK_DROP =
  "ALTER TABLE git_repository_links DROP CONSTRAINT IF EXISTS git_repository_links_connection_id_fkey";
const GIT_LINK_LAST_DELIVERED_ALTER =
  "ALTER TABLE git_repository_links ADD COLUMN IF NOT EXISTS last_delivered_at TIMESTAMPTZ";
/**
 * Re-runs share `(project_id, git_sha)` by design (ULID build ids), so the
 * lookup index must not be unique. Existing databases created it UNIQUE —
 * drop and recreate it plain.
 */
const BUILDS_GITSHA_DEDUP = "DROP INDEX IF EXISTS builds_project_gitsha_idx";
const BUILDS_GITSHA_INDEX =
  "CREATE INDEX IF NOT EXISTS builds_project_gitsha_idx ON builds (project_id, git_sha)";

/** Build lists read `(project_id [, git_branch]) ORDER BY created_at DESC`; these serve it without a sort. */
const BUILDS_LIST_INDEXES = [
  "CREATE INDEX IF NOT EXISTS builds_project_created_idx ON builds (project_id, created_at)",
  "CREATE INDEX IF NOT EXISTS builds_project_branch_created_idx ON builds (project_id, git_branch, created_at)",
  "DROP INDEX IF EXISTS builds_git_branch_idx",
];

const PROJECT_BROWSERS_ALTER = "ALTER TABLE projects ADD COLUMN IF NOT EXISTS browsers TEXT";
const PROJECT_MODES_ALLOWLIST_ALTER =
  "ALTER TABLE projects ADD COLUMN IF NOT EXISTS modes_allowlist TEXT";
const SNAPSHOT_MODE_ALTER = "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS mode TEXT";
const SNAPSHOT_BROWSER_ALTER =
  "ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS browser TEXT NOT NULL DEFAULT 'chromium'";
const BASELINE_MODE_ALTER = "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS mode TEXT";
const BASELINE_BROWSER_ALTER =
  "ALTER TABLE baselines ADD COLUMN IF NOT EXISTS browser TEXT NOT NULL DEFAULT 'chromium'";
/** Swap the viewport-only unique indexes for the browser-aware ones (rows default to chromium). */
const IDENTITY_STATEMENTS = [
  "DROP INDEX IF EXISTS snapshots_build_story_viewport_idx",
  "DROP INDEX IF EXISTS baselines_project_story_viewport_branch_idx",
  "CREATE UNIQUE INDEX IF NOT EXISTS snapshots_build_story_mode_browser_idx ON snapshots (build_id, story_id, viewport_name, browser)",
  "CREATE INDEX IF NOT EXISTS snapshots_project_story_mode_idx ON snapshots (project_id, story_id, viewport_name, browser)",
  "CREATE UNIQUE INDEX IF NOT EXISTS baselines_project_story_mode_browser_branch_idx ON baselines (project_id, story_id, viewport_name, browser, branch)",
  // One build per (project, idempotency key); the column is new in this release, so no row repeats a key (ADR 0044).
  "CREATE UNIQUE INDEX IF NOT EXISTS builds_project_idempotency_idx ON builds (project_id, idempotency_key)",
];

async function migrateSnapshotColumns(run: MigrationRunner, logger?: Logger): Promise<void> {
  await run(SNAPSHOT_INFRA_HASH_ALTER);
  await run(SNAPSHOT_INHERITED_ALTER);
  await run(SNAPSHOT_BASELINE_ID_ALTER);
  await run(SNAPSHOT_BASELINE_VERSION_ALTER);
  await migrateComparisonColumns(run);
  await run(SNAPSHOT_DESIGN_URL_ALTER);
  await run(SNAPSHOT_ENV_CHANGE_ALTER);
  await run(SNAPSHOT_DURATION_ALTER);
  await run(SNAPSHOT_A11Y_ALTER);
  await migrateCaptureIdentityColumns(run, logger);
}

async function migrateComparisonColumns(run: MigrationRunner): Promise<void> {
  await run(SNAPSHOT_SOURCE_BUILD_ALTER);
  await run(SNAPSHOT_COMPARISON_IMAGE_ALTER);
  await run(SNAPSHOT_COMPARISON_METADATA_ALTER);
}

async function migrateCaptureIdentityColumns(run: MigrationRunner, logger?: Logger): Promise<void> {
  await run(SNAPSHOT_MODE_ALTER);
  await run(SNAPSHOT_BROWSER_ALTER);
  await run(BASELINE_MODE_ALTER);
  await run(BASELINE_BROWSER_ALTER);
  await run(PROJECT_BROWSERS_ALTER);
  await run(PROJECT_MODES_ALLOWLIST_ALTER);
  await runUniqueIndex(run, DESIGN_LINKS_UNIQUE_INDEX, logger);
  await Promise.all(
    LEGACY_DESIGN_DROPS.map(async (statement) => {
      await run(statement);
    }),
  );
}

async function migrateBaselineColumns(run: MigrationRunner): Promise<void> {
  await run(BASELINE_INFRA_HASH_ALTER);
  await run(BASELINE_FINGERPRINT_ALTER);
  await run(BASELINE_SOURCE_BUILD_ALTER);
  for (const statement of BASELINE_PREVIOUS_ALTERS) {
    // oxlint-disable-next-line no-await-in-loop -- one connection runs the migration in order
    await run(statement);
  }
}

async function migrateProjectExtras(run: MigrationRunner, logger?: Logger): Promise<void> {
  await run(EXECUTE_PLAY_ALTER);
  await run(PLAY_TIMEOUT_MS_ALTER);
  await run(PROJECT_AUTOMIGRATE_ALTER);
  await run(PROJECT_AI_PROFILE_ALTER);
  await migrateProjectReviewColumns(run);
  await migrateSnapshotColumns(run, logger);
  await migrateBaselineColumns(run);
  await migrateBuildColumns(run);
  await migrateProjectSwitches(run);
  await migrateRecentColumns(run);
}

/** Per-project capture switches added after `run_a11y`; each is an idempotent `ADD COLUMN`. */
async function migrateProjectSwitches(run: MigrationRunner): Promise<void> {
  await run(RUN_TESTS_ALTER);
  await run(SWITCH_STORIES_ALTER);
  await run(STRICT_ENVIRONMENT_ALTER);
}

/** Columns added after the first adapter release; each is an idempotent `ADD COLUMN IF NOT EXISTS`. */
async function migrateRecentColumns(run: MigrationRunner): Promise<void> {
  await migrateDesignColumns(run);
  await migrateUnstableColumns(run);
  await run(REQUIRE_VERIFIED_DEFAULT_ALTER);
  await run(BUILD_BRANCH_VERIFIED_ALTER);
}

async function migrateUnstableColumns(run: MigrationRunner): Promise<void> {
  await run(SNAPSHOT_UNSTABLE_ALTER);
  await run(DETECT_UNSTABLE_ALTER);
  await run(CONTENT_USE_SIZE_ALTER);
}

async function migrateDesignColumns(run: MigrationRunner): Promise<void> {
  await run(DESIGN_NODE_NOTIFIED_ALTER);
}

async function migrateProjectReviewColumns(run: MigrationRunner): Promise<void> {
  await run(PROJECT_REVIEW_ENABLED_ALTER);
  await run(PROJECT_REVIEW_APPROVALS_ALTER);
  await run(PROJECT_STORYBOOK_URL_TTL_ALTER);
  await run(PROJECT_COMPONENT_OWNERS_ALTER);
}

async function migrateBuildRetentionColumns(run: MigrationRunner): Promise<void> {
  await run(BUILD_RETENTION_STATE_ALTER);
  await run(BUILD_BASELINE_SHA_ALTER);
  await migrateBuildSkippedFrom(run);
}

async function migrateBuildColumns(run: MigrationRunner): Promise<void> {
  await run(BUILD_AFFECTED_ONLY_ALTER);
  await migrateBuildRetentionColumns(run);
  await run(BUILD_CHANGED_FILES_ALTER);
  await run(BUILD_AFFECTED_PATHS_ALTER);
  await run(BUILD_INHERITED_COUNT_ALTER);
  await run(BUILD_TEST_RESULTS_ALTER);
  await run(BUILD_REVIEW_CYCLE_ALTER);
  await run(BUILD_REVIEW_REQUESTED_CYCLE_ALTER);
  await migrateBuildRunColumns(run);
}

async function migrateBuildRunColumns(run: MigrationRunner): Promise<void> {
  await run(BUILD_CAPTURE_JOB_ALTER);
  await run(BUILD_CAPTURE_GENERATION_ALTER);
  await run(BUILD_MANIFEST_SHA_ALTER);
  await run(PROJECT_CANCEL_SUPERSEDED_ALTER);
}

/** The column first, then the index on it: the DDL cannot index a column an old table lacks. */
async function migrateBuildSkippedFrom(run: MigrationRunner): Promise<void> {
  await run(BUILD_SKIPPED_FROM_ALTER);
  await run(BUILD_SKIPPED_FROM_INDEX);
  await run(BUILD_SUPERSEDED_ALTER);
  await run(BUILD_IDEMPOTENCY_ALTER);
}

/** Runs `use` with one dedicated connection's row-query runner, then releases the connection. */
export type MigrationSession = <T>(use: (run: MigrationRunner) => Promise<T>) => Promise<T>;

/** Arbitrary constant naming the migration lock ("StoryShelf" as hex-ish digits). */
const MIGRATION_LOCK_KEY = 5_370_011_001;

/**
 * Run `runMigrations` under a session-level advisory lock on one dedicated connection, so two
 * first migrations on an empty database take turns instead of racing `CREATE TABLE IF NOT EXISTS`
 * (which fails with a `pg_type` unique violation). The lock is session-level, not
 * transaction-level, because `runUniqueIndex` catches a statement failure and a transaction would
 * be aborted by it. It is released explicitly; a dropped connection releases it too.
 */
export async function runMigrationsLocked(
  session: MigrationSession,
  logger?: Logger,
  release?: string,
): Promise<void> {
  await session(async (run) => {
    await run(`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
    try {
      await runMigrations(run, logger, release);
    } finally {
      await run(`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`);
    }
  });
}

/** Run the full migration set through any row-query runner. */
export async function runMigrations(
  run: MigrationRunner,
  logger?: Logger,
  release?: string,
): Promise<void> {
  await gatedMigration({
    release,
    logger,
    store: sqlSchemaLevelStore(run, "postgres"),
    migrate: async () => {
      await migrateEverything(run, logger);
    },
  });
}

async function migrateEverything(run: MigrationRunner, logger?: Logger): Promise<void> {
  await assertReviewSchema(run);
  await run(DDL);
  await migrateCoreColumns(run);
  await migrateUserAuthColumns(run);
  await migrateCaptureJobSingleFlight(run);
  await migrateProjectExtras(run, logger);
  // An unfenced build would let a late crash hook fail a newer run.
  await run(BUILD_CAPTURE_JOB_BACKFILL);
  await applyIdentityStatements(run, logger);
  await migrateCommentsTable(run);
  await migrateNotificationColumns(run);
}

/**
 * If the columns cannot be added the boot must fail loudly, because a missing `disabled` column
 * means access control silently does not work. `ADD COLUMN IF NOT EXISTS` is already idempotent,
 * so there is no "already done" error to ignore.
 */
async function migrateUserAuthColumns(run: MigrationRunner): Promise<void> {
  for (const statement of USER_AUTH_ALTERS) {
    // oxlint-disable-next-line no-await-in-loop -- ordered, and a failure must stop the boot
    await run(statement);
  }
}

async function migrateCaptureJobSingleFlight(run: MigrationRunner): Promise<void> {
  for (const statement of CAPTURE_JOB_SINGLE_FLIGHT) {
    // oxlint-disable-next-line no-await-in-loop -- ordered (columns, then the index), and a failure must stop the boot
    await run(statement);
  }
}

async function migrateRunA11yDefault(run: MigrationRunner): Promise<void> {
  await run(RUN_A11Y_ALTER);
  await run(RUN_A11Y_DEFAULT_ALTER);
}

async function migrateBuildsListIndexes(run: MigrationRunner): Promise<void> {
  await run(BUILDS_GITSHA_DEDUP);
  await run(BUILDS_GITSHA_INDEX);
  for (const statement of BUILDS_LIST_INDEXES) {
    // oxlint-disable-next-line no-await-in-loop -- ordered DDL
    await run(statement);
  }
}

async function migrateCoreColumns(run: MigrationRunner): Promise<void> {
  await run(STORYBOOK_META_ALTER);
  await migrateRunA11yDefault(run);
  await run(PROJECT_BROWSER_ALTER);
  await run(PROJECT_VIEWPORTS_ALTER);
  await run(WEBHOOK_SECRET_ALTER);
  await run(WEBHOOK_SECRET_DROP);
  await run(TOKEN_USER_ALTER);
  await run(MEMBER_SOURCE_ALTER);
  await migrateBuildsListIndexes(run);
  await widenReferenceGeneration(run);
}

/**
 * Only a column that is still INTEGER is altered, so later boots take no lock. A preset without the
 * advisory lock can send the ALTER twice; on a BIGINT column Postgres then rewrites nothing.
 */
async function widenReferenceGeneration(run: MigrationRunner): Promise<void> {
  const rows = (await run(REFERENCE_GENERATION_TYPE_QUERY)) as { data_type: string }[];
  if (rows[0]?.data_type === "integer") {
    await run(REFERENCE_GENERATION_WIDEN);
  }
}

async function applyIdentityStatements(run: MigrationRunner, logger?: Logger): Promise<void> {
  for (const statement of IDENTITY_STATEMENTS) {
    // oxlint-disable-next-line no-await-in-loop -- ordered: drop old indexes, then create new
    await (statement.startsWith("CREATE UNIQUE INDEX")
      ? runUniqueIndex(run, statement, logger)
      : run(statement));
  }
}

/** SQLSTATE of a unique violation: a unique index over rows that already repeat its key. */
const UNIQUE_VIOLATION = "23505";

/**
 * Create a unique index. Rows from before the index may already repeat its key, which fails the
 * statement with a unique violation; that one error is skipped (the index is then not built) and
 * every other failure stops the boot.
 */
async function runUniqueIndex(run: MigrationRunner, sql: string, logger?: Logger): Promise<void> {
  try {
    await run(sql);
  } catch (error) {
    if ((error as { code?: unknown }).code !== UNIQUE_VIOLATION) {
      throw error;
    }
    await reportSkippedIndex(run, sql, logger);
  }
}

/** Say once that the index was skipped, with how many keys repeat (never a row). */
async function reportSkippedIndex(
  run: MigrationRunner,
  sql: string,
  logger: Logger | undefined,
): Promise<void> {
  const parsed = parseUniqueIndex(sql);
  if (parsed === null) return;
  const rows = (await run(duplicateGroupsSql(parsed.table, parsed.columns))) as {
    duplicate_groups?: unknown;
  }[];
  logSkippedIndex(logger, { ...parsed, duplicateGroups: Number(rows[0]?.duplicate_groups ?? 0) });
}

async function migrateNotificationColumns(run: MigrationRunner): Promise<void> {
  await run(NOTIFICATION_LAST_ERROR_ALTER);
  await run(NOTIFICATION_LAST_ERROR_AT_ALTER);
  await run(NOTIFICATION_LAST_DELIVERED_ALTER);
  await run(GIT_LINK_LAST_DELIVERED_ALTER);
  await run(GIT_LINK_CONNECTION_FK_DROP);
}

/** The columns the comments table gained after it first shipped. */
async function migrateCommentColumns(run: MigrationRunner): Promise<void> {
  await run(COMMENT_STORY_ID_ALTER);
  await run(COMMENT_MENTIONS_ALTER);
  await run(SUBSCRIPTION_REVIEW_REQUESTS_ALTER);
  await run(COMMENT_KIND_ALTER);
  await run(COMMENT_RESOLVED_AT_ALTER);
  await run(COMMENT_RESOLVED_BY_ALTER);
}

async function migrateCommentsTable(run: MigrationRunner): Promise<void> {
  await migrateCommentColumns(run);
  const rows = (await run(
    "SELECT is_nullable FROM information_schema.columns WHERE table_name='comments' AND column_name='user_id'",
  )) as { is_nullable: string }[];
  // Dropping NOT NULL on a nullable column is a no-op, so only a column that still has it needs the ALTER.
  if (rows[0]?.is_nullable === "NO") {
    await run("ALTER TABLE comments ALTER COLUMN user_id DROP NOT NULL");
  }
}
