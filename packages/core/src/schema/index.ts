/**
 * Database schema: row types (type-only).
 *
 * Core schema is now type-only — no runtime table definitions.
 * Table handles and the Drizzle schema object live in
 * `packages/db/src/sqlite` (shared by every `./*` preset subpath).
 * Row interfaces remain here for domain-layer typing.
 */

/** Baseline row as stored in the `baselines` table. */
export type { Baseline } from "./baseline.ts";
/** Build row as stored in the `builds` table. */
export type { BranchVerification, Build, RetentionState } from "./build.ts";
/** A capture attempt and its log lines for a single build run. */
export type { CaptureAttempt, CaptureLog, CaptureLogLevel } from "./capture-attempt.ts";
export type { CaptureShard, CaptureShardKind, CaptureShardStatus } from "./capture-shard.ts";
/** Job and attempt rows of the database queue (`capture_jobs`). */
export type {
  CaptureAttemptStatus,
  CaptureJobEntry,
  CaptureJobKind,
  CaptureJobRow,
  CaptureJobStatus,
} from "./capture-job.ts";
/** Build-level review verdict row (`build_reviews`). */
export type { BuildReview } from "./build-review.ts";
/** Component row of a published build (`build_components`). */
export type { BuildComponent } from "./build-component.ts";
export { SCHEMA_META_ID, type SchemaMeta } from "./schema-meta.ts";
export type { SiteSetting } from "./site-setting.ts";
export { SHELF_DEFAULTS_ID, type ShelfDefaultsRow } from "./shelf-defaults.ts";
/** Git connection and project repository link rows. */
export type {
  ConfiguredGitConnection,
  GitConnectionProvider,
  GitConnectionRow,
  GitRepositoryLinkRow,
  GitRepositoryLinkState,
} from "./git-connection.ts";
/** Review comment row as stored in the `comments` table. */
export type { Comment, CommentMention } from "./comment.ts";
/** Build label and label type rows. */
export type { BuildLabel, LabelType } from "./label.ts";
/** A user's OAuth connection to an external service. */
export type { UserConnection } from "./connection.ts";
/** Design link, provider credential and cached design node rows. */
export type { DesignCredential, DesignLink, DesignNode } from "./design.ts";
/** Project link and per-build package usage rows. */
export type { BuildPackageUsage, ProjectLink } from "./usage.ts";
/** Project membership row linking a user to a project role. */
export type { ProjectMember } from "./member.ts";
/** Identity-provider group to project-role mapping row. */
export type { ProjectGroupMapping } from "./project-group-mapping.ts";
/** Insight, AI usage and budget-alert rows. */
export type {
  AiBudgetAlertRow,
  AiUsageRow,
  InsightKind,
  InsightRow,
  InsightStatus,
} from "./insight.ts";
/** Notification channel and per-user subscription rows. */
export type { NotificationChannelRow, NotificationSubscriptionRow } from "./notification.ts";
/** One send attempt to a webhook or git link. */
export type { DeliveryLogRow, DeliveryOutcome, DeliveryTargetKind } from "./delivery-log.ts";
/** A device registered for web push. */
export type { PushSubscriptionRow } from "./push.ts";
/** Project row and its embedded Storybook metadata. */
export type { Project, StorybookMeta } from "./project.ts";
/** Snapshot row capturing a single story at one viewport. */
export type { Snapshot } from "./snapshot.ts";
/** Per-project git provider status-check configuration row. */
/** CI token row (stores only the hash). */
export type { Token } from "./token.ts";
/** User row for authenticated identities. */
export type { User } from "./user.ts";
/** Webhook subscription row. */
export type { Webhook } from "./webhook.ts";

/** Placeholder schema type — Drizzle schema lives in the db adapters. */
export type Schema = Record<string, unknown>;
