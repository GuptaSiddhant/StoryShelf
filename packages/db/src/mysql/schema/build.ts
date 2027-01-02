import type { RetentionState } from "@storyshelf/core/schema";
import type { BranchVerification } from "@storyshelf/core/schema";
import type { BuildStatus } from "@storyshelf/core/types";
import {
  boolean,
  index,
  int,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { datetime } from "./datetime.ts";
import { projects } from "./project.ts";

/** Narrow `builds` table definition. */
export const builds = mysqlTable(
  "builds",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    gitSha: text("git_sha").notNull(),
    gitBranch: text("git_branch").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    branchVerified: varchar("branch_verified", { length: 16 }).$type<BranchVerification>(),
    authorEmail: text("author_email"),
    authorName: text("author_name"),
    message: text("message"),
    public: boolean("public").notNull().default(false),
    status: text("status").$type<BuildStatus>().notNull().default("pending"),
    /** `available`, or `deleting` once a deletion is claimed (ADR 0039); never back. */
    retentionState: varchar("retention_state", { length: 16 })
      .$type<RetentionState>()
      .notNull()
      .default("available"),
    snapshotCount: int("snapshot_count").notNull().default(0),
    changedCount: int("changed_count").notNull().default(0),
    approvedCount: int("approved_count").notNull().default(0),
    rejectedCount: int("rejected_count").notNull().default(0),
    /** Snapshots inherited from the baseline without rendering (affected capture). */
    inheritedCount: int("inherited_count").notNull().default(0),
    affectedOnly: boolean("affected_only").notNull().default(true),
    baselineSha: text("baseline_sha"),
    changedFiles: text("changed_files"),
    affectedImportPaths: text("affected_import_paths"),
    testResults: text("test_results"),
    captureGeneration: int("capture_generation").notNull().default(0),
    reviewCycle: int("review_cycle").notNull().default(0),
    reviewRequestedCycle: int("review_requested_cycle"),
    captureJobId: varchar("capture_job_id", { length: 26 }),
    skippedFromBuildId: varchar("skipped_from_build_id", { length: 26 }),
    supersededByBuildId: varchar("superseded_by_build_id", { length: 26 }),
    idempotencyKey: varchar("idempotency_key", { length: 191 }),
    manifestSha256: varchar("manifest_sha256", { length: 64 }),
    createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { mode: "string", fsp: 3 }).notNull(),
  },
  (t) => [
    index("builds_project_gitsha_idx").on(t.projectId, t.gitSha),
    index("builds_skipped_from_idx").on(t.skippedFromBuildId),
    uniqueIndex("builds_project_idempotency_idx").on(t.projectId, t.idempotencyKey),
    index("builds_project_created_idx").on(t.projectId, t.createdAt),
    index("builds_project_branch_created_idx").on(t.projectId, t.gitBranch, t.createdAt),
  ],
);

/** A build row. */
export interface Build {
  id: string;
  projectId: string;
  gitSha: string;
  gitBranch: string;
  isDefault: boolean;
  branchVerified: BranchVerification | null;
  authorEmail: string | null;
  authorName: string | null;
  message: string | null;
  public: boolean;
  status: BuildStatus;
  retentionState: RetentionState;
  snapshotCount: number;
  changedCount: number;
  approvedCount: number;
  rejectedCount: number;
  inheritedCount: number;
  affectedOnly: boolean;
  baselineSha: string | null;
  changedFiles: string | null;
  affectedImportPaths: string | null;
  testResults: string | null;
  captureGeneration: number;
  reviewCycle: number;
  reviewRequestedCycle: number | null;
  captureJobId: string | null;
  skippedFromBuildId: string | null;
  supersededByBuildId: string | null;
  idempotencyKey: string | null;
  manifestSha256: string | null;
  createdAt: string;
  updatedAt: string;
}
