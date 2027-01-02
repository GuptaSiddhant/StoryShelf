/**
 * `builds` and the ADR 0039 lifecycle tables that hang off it, as neutral tables (spike #800).
 * `@storyshelf/db` generates its boot DDL from them; its adapters still query through the
 * hand-written Drizzle schemas, and the lifecycle tables with SQL of their own.
 */
import type { BranchVerification, RetentionState } from "../../schema/build.ts";
import type { BuildStatus } from "../../types.ts";
import {
  bigint,
  bool,
  enumOf,
  id,
  int,
  key,
  text,
  timestamp,
  type NeutralColumn,
} from "../columns.ts";
import { defineTable, index, uniqueIndex, type CheckSpec } from "../define-table.ts";

const projectId = (): NeutralColumn<string, true> =>
  id("project_id").notNull().references("projects", "id", "cascade");

export const builds = defineTable(
  "builds",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    gitSha: key("git_sha", 64).notNull(),
    gitBranch: key("git_branch", 255).notNull(),
    /**
     * The build counts as a default-branch build: it auto-approves, moves the default-branch
     * baselines and drops orphans. Set at upload from the branch the uploader names, then replaced
     * by the capture job with `defaultBranchStanding`'s answer before anything reads it.
     */
    isDefault: bool("is_default").notNull().default(false),
    /** The git host's answer to a default-branch claim; null when the build claims no default branch or was not checked yet. */
    branchVerified: key("branch_verified", 16).$type<BranchVerification>(),
    authorEmail: text("author_email"),
    authorName: text("author_name"),
    message: text("message"),
    public: bool("public").notNull().default(false),
    status: key("status", 32).$type<BuildStatus>().notNull().default("pending"),
    retentionState: key("retention_state", 16)
      .$type<RetentionState>()
      .notNull()
      .default("available"),
    snapshotCount: int("snapshot_count").notNull().default(0),
    changedCount: int("changed_count").notNull().default(0),
    approvedCount: int("approved_count").notNull().default(0),
    rejectedCount: int("rejected_count").notNull().default(0),
    /** Snapshots inherited from the baseline without rendering (affected capture); a subset of `snapshotCount`. */
    inheritedCount: int("inherited_count").notNull().default(0),
    /** Affected capture enabled for this build (default true). */
    affectedOnly: bool("affected_only").notNull().default(true),
    /** Ancestor commit the affected set was computed against, if any. */
    baselineSha: text("baseline_sha"),
    /** JSON array of repo-relative changed files, if computed. */
    changedFiles: text("changed_files"),
    /** JSON array of affected story import paths; null means full capture. */
    affectedImportPaths: text("affected_import_paths"),
    /**
     * JSON array of the results of the build's Storybook `.test()` entries (`TestResult`); null when
     * the project does not run tests or the Storybook has none.
     */
    testResults: text("test_results"),
    /**
     * Orders the writers of {@link Build.captureJobId}: a retry reset advances it, and an enqueue
     * stamps its job only while the generation it read is still current, so a stale enqueue never
     * overwrites a newer run's ownership. Starts at 0.
     */
    captureGeneration: int("capture_generation").notNull().default(0),
    /** Times the build went back to `pending` from a verdict; each starts a new review cycle (ADR 0013). */
    reviewCycle: int("review_cycle").notNull().default(0),
    /** The review cycle whose `review:requested` was already announced; null until the first. */
    reviewRequestedCycle: int("review_requested_cycle"),
    /**
     * The capture job whose run owns this build, stamped when the build is enqueued and cleared on
     * reset. A late crash hook compares it with its own job id, so it never fails a newer run. Null
     * means no run owns the build.
     */
    captureJobId: id("capture_job_id", 26),
    /**
     * For a `skipped` build, the real build whose outcome it repeats (ADR 0044); null on every other
     * build. Never another skipped build: creation resolves a chain to its source.
     */
    skippedFromBuildId: id("skipped_from_build_id", 26),
    /**
     * The build that replaced this one (ADR 0044 decision 4, ADR 0045): for a `skipped` build, the
     * normal build of the same project, branch and commit; for a build cancelled as superseded, the
     * newer build that cancelled it (set in the write that cancels, the build stays `cancelled`).
     * Null otherwise.
     */
    supersededByBuildId: id("superseded_by_build_id", 26),
    /** The CLI's per-run key: a repeated key returns the build it created. Unique per project. */
    idempotencyKey: key("idempotency_key", 191),
    /**
     * Hash of the manifest the file-by-file upload accepted (write-once publish, ADR 0051). Null
     * until a manifest claims it, and again after a failed publish releases it.
     */
    manifestSha256: key("manifest_sha256", 64),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  {
    indexes: [
      index("builds_project_gitsha_idx", ["projectId", "gitSha"]),
      index("builds_skipped_from_idx", ["skippedFromBuildId"]),
      uniqueIndex("builds_project_idempotency_idx", ["projectId", "idempotencyKey"]),
      index("builds_project_created_idx", ["projectId", "createdAt"]),
      index("builds_project_branch_created_idx", ["projectId", "gitBranch", "createdAt"]),
    ],
  },
);

const OWNER_TYPES = ["baseline", "investigation"] as const;
const ownerTypeCheck = (table: string): CheckSpec => ({
  name: `${table}_owner_type_check`,
  sql: "owner_type IN ('baseline', 'investigation')",
});

export const buildReferences = defineTable(
  "build_references",
  {
    projectId: projectId(),
    ownerType: enumOf("owner_type", OWNER_TYPES).notNull(),
    ownerId: id("owner_id").notNull(),
    buildId: id("build_id").notNull().references("builds", "id", "restrict"),
  },
  {
    primaryKey: { columns: ["projectId", "ownerType", "ownerId", "buildId"] },
    indexes: [index("build_references_build_idx", ["buildId"])],
    checks: [ownerTypeCheck("build_references")],
  },
);

export const buildReferenceGenerations = defineTable(
  "build_reference_generations",
  {
    projectId: projectId(),
    ownerType: enumOf("owner_type", OWNER_TYPES).notNull(),
    ownerId: id("owner_id").notNull(),
    generation: bigint("generation").notNull(),
  },
  {
    primaryKey: { columns: ["projectId", "ownerType", "ownerId"] },
    checks: [
      ownerTypeCheck("build_reference_generations"),
      { name: "build_reference_generations_generation_check", sql: "generation >= 0" },
    ],
  },
);

export const buildDeletions = defineTable("build_deletions", {
  buildId: id("build_id").primaryKey().references("builds", "id", "cascade"),
  projectId: projectId(),
  contentReleasedAt: timestamp("content_released_at"),
  storageDeletedAt: timestamp("storage_deleted_at"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

export const buildContentReleases = defineTable(
  "build_content_releases",
  {
    buildId: id("build_id").notNull().references("builds", "id", "cascade"),
    contentHash: key("content_hash", 128).notNull(),
    releasedAt: timestamp("released_at").notNull(),
  },
  { primaryKey: { columns: ["buildId", "contentHash"] } },
);
