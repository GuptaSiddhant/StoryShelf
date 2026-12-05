import type {
  BuildComponent,
  BuildReview,
  CaptureJobRow,
  CaptureShard,
} from "@storyshelf/core/schema";
import { expect, expectTypeOf, it } from "vitest";
import { DDL, IDENTITY_STATEMENTS } from "./ddl.ts";
import type { baselines } from "./schema/baseline.ts";
import type { Baseline } from "./schema/baseline.ts";
import type { buildComponents } from "./schema/build-component.ts";
import type { buildReviews } from "./schema/build-review.ts";
import type { builds } from "./schema/build.ts";
import type { Build } from "./schema/build.ts";
import type { captureAttempts, captureLogs } from "./schema/capture-attempt.ts";
import type { CaptureAttempt, CaptureLog } from "./schema/capture-attempt.ts";
import type { captureJobs } from "./schema/capture-job.ts";
import type { captureShards } from "./schema/capture-shard.ts";
import type { comments } from "./schema/comment.ts";
import type { Comment } from "./schema/comment.ts";
import type { designCredentials, designLinks, designNodes } from "./schema/design.ts";
import type { DesignCredential, DesignLink, DesignNode } from "./schema/design.ts";
import type { aiBudgetAlerts, aiUsage, insights } from "./schema/insight.ts";
import type { AiBudgetAlert, AiUsage, Insight } from "./schema/insight.ts";
import type { buildLabels, labelTypes } from "./schema/label.ts";
import type { BuildLabel, LabelType } from "./schema/label.ts";
import type { projectMembers } from "./schema/member.ts";
import type { ProjectMember } from "./schema/member.ts";
import type { notificationChannels, notificationSubscriptions } from "./schema/notification.ts";
import type { NotificationChannel, NotificationSubscription } from "./schema/notification.ts";
import type { projectGroupMappings } from "./schema/project-group-mapping.ts";
import type { ProjectGroupMapping } from "./schema/project-group-mapping.ts";
import type { projects } from "./schema/project.ts";
import type { Project } from "./schema/project.ts";
import type { snapshots } from "./schema/snapshot.ts";
import type { Snapshot } from "./schema/snapshot.ts";
import type { tokens } from "./schema/token.ts";
import type { Token } from "./schema/token.ts";
import type { buildPackageUsage, projectLinks } from "./schema/usage.ts";
import type { BuildPackageUsage, ProjectLink } from "./schema/usage.ts";
import type { users } from "./schema/user.ts";
import type { User } from "./schema/user.ts";
import type { webhooks } from "./schema/webhook.ts";
import type { Webhook } from "./schema/webhook.ts";

/**
 * Pin the hand-written row interfaces in `schema.ts` to Drizzle's inferred
 * row types. If a column changes, these assertions fail at typecheck time —
 * update the interface alongside the migration.
 */
it("row interfaces match drizzle inference exactly", () => {
  expectTypeOf<Project>().toEqualTypeOf<typeof projects.$inferSelect>();
  expectTypeOf<Build>().toEqualTypeOf<typeof builds.$inferSelect>();
  expectTypeOf<CaptureAttempt>().toEqualTypeOf<typeof captureAttempts.$inferSelect>();
  expectTypeOf<CaptureLog>().toEqualTypeOf<typeof captureLogs.$inferSelect>();
  expectTypeOf<CaptureShard>().toEqualTypeOf<typeof captureShards.$inferSelect>();
  expectTypeOf<CaptureJobRow>().toEqualTypeOf<typeof captureJobs.$inferSelect>();
  expectTypeOf<BuildComponent>().toEqualTypeOf<typeof buildComponents.$inferSelect>();
  expectTypeOf<BuildReview>().toEqualTypeOf<typeof buildReviews.$inferSelect>();
  expectTypeOf<Snapshot>().toEqualTypeOf<typeof snapshots.$inferSelect>();
  expectTypeOf<Baseline>().toEqualTypeOf<typeof baselines.$inferSelect>();
  expectTypeOf<Comment>().toEqualTypeOf<typeof comments.$inferSelect>();
  expectTypeOf<LabelType>().toEqualTypeOf<typeof labelTypes.$inferSelect>();
  expectTypeOf<BuildLabel>().toEqualTypeOf<typeof buildLabels.$inferSelect>();
  expectTypeOf<ProjectLink>().toEqualTypeOf<typeof projectLinks.$inferSelect>();
  expectTypeOf<BuildPackageUsage>().toEqualTypeOf<typeof buildPackageUsage.$inferSelect>();
  expectTypeOf<DesignLink>().toEqualTypeOf<typeof designLinks.$inferSelect>();
  expectTypeOf<DesignCredential>().toEqualTypeOf<typeof designCredentials.$inferSelect>();
  expectTypeOf<DesignNode>().toEqualTypeOf<typeof designNodes.$inferSelect>();
  expectTypeOf<Token>().toEqualTypeOf<typeof tokens.$inferSelect>();
  expectTypeOf<Webhook>().toEqualTypeOf<typeof webhooks.$inferSelect>();
  expectTypeOf<NotificationChannel>().toEqualTypeOf<typeof notificationChannels.$inferSelect>();
  expectTypeOf<NotificationSubscription>().toEqualTypeOf<
    typeof notificationSubscriptions.$inferSelect
  >();
  expectTypeOf<User>().toEqualTypeOf<typeof users.$inferSelect>();
  expectTypeOf<Insight>().toEqualTypeOf<typeof insights.$inferSelect>();
  expectTypeOf<AiUsage>().toEqualTypeOf<typeof aiUsage.$inferSelect>();
  expectTypeOf<AiBudgetAlert>().toEqualTypeOf<typeof aiBudgetAlerts.$inferSelect>();
  expectTypeOf<ProjectMember>().toEqualTypeOf<typeof projectMembers.$inferSelect>();
  expectTypeOf<ProjectGroupMapping>().toEqualTypeOf<typeof projectGroupMappings.$inferSelect>();
});

const DDL_TABLES = [
  "projects",
  "builds",
  "capture_attempts",
  "capture_logs",
  "capture_shards",
  "capture_jobs",
  "build_components",
  "build_reviews",
  "site_settings",
  "shelf_defaults",
  "snapshots",
  "baselines",
  "comments",
  "label_types",
  "build_labels",
  "project_links",
  "build_package_usage",
  "tokens",
  "webhooks",
  "notification_channels",
  "notification_subscriptions",
  "push_subscriptions",
  "delivery_log",
  "insights",
  "ai_usage",
  "ai_budget_alerts",
  "users",
  "project_members",
  "project_group_mappings",
  "user",
  "session",
  "account",
  "verification",
];

const DDL_INDEXES = [
  "builds_project_gitsha_idx",
  "builds_project_created_idx",
  "builds_project_branch_created_idx",
  "capture_attempts_build_no_idx",
  "capture_attempts_build_id_idx",
  "capture_logs_attempt_seq_idx",
  "capture_shards_build_kind_ordinal_idx",
  "capture_shards_build_id_idx",
  "capture_jobs_poll_idx",
  "capture_jobs_job_id_idx",
  "capture_jobs_build_id_idx",
  "capture_jobs_entry_created_idx",
  "capture_jobs_entry_status_finished_idx",
  "snapshots_build_id_idx",
  "baselines_project_story_idx",
  "comments_build_id_idx",
  "build_reviews_build_id_idx",
  "label_types_project_key_idx",
  "build_labels_build_type_value_idx",
  "project_links_downstream_package_idx",
  "build_package_usage_build_id_idx",
  "project_members_project_user_idx",
  "project_group_mappings_project_group_idx",
  "notification_channels_project_id_idx",
  "notification_subscriptions_project_user_idx",
  "insights_triage_unique_idx",
  "insights_health_unique_idx",
  "ai_usage_created_at_idx",
  "session_token_idx",
  "session_user_id_idx",
  "account_user_id_idx",
  "verification_identifier_idx",
];

/**
 * Pin the hand-written `DDL` string to the Drizzle definitions. `ddl.ts` is
 * intentionally hand-written (drizzle-orm cannot emit SQLite DDL); if a
 * table or index changes in `schema/`, update `DDL` alongside it.
 */
it("DDL covers every table and index", () => {
  for (const table of DDL_TABLES) {
    expect(DDL).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
  }
  for (const index of DDL_INDEXES) {
    expect(DDL).toContain(index);
  }
  // Browser-aware indexes reference a column older volumes only gain after ensureColumns.
  const identity = IDENTITY_STATEMENTS.join("\n");
  expect(identity).toContain("snapshots_build_story_mode_browser_idx");
  expect(identity).toContain("baselines_project_story_mode_browser_branch_idx");
  expect(identity).toContain("snapshots_project_import_path_idx");
  expect(identity).toContain("snapshots_project_story_mode_idx");
  expect(identity).toContain("design_links_project_import_path_idx");
});
