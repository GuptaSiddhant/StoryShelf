/**
 * Domain models: constructor-injected data operations over a DatabaseAdapter.
 *
 * Routers and workers import models through this barrel
 * (`@storyshelf/core/models`); per-entity modules stay importable too.
 */
export { BaselineModel } from "./baseline.ts";
export { BaselineApprovalConflict } from "./baseline-approval.ts";
export { BaselineWriteConflict } from "./baseline-conflict.ts";
export { BaselinePromotionRefused } from "./baseline-promotion-refused.ts";
export {
  MIGRATION_NOTICE_DAYS,
  migratedCounts,
  recentMigrations,
  type ProjectMigrations,
} from "./environment-migration.ts";
export { isMismatchRow } from "./migrated-row.ts";
export { previousBaselineOf, type PreviousBaseline } from "./baseline-previous.ts";
export { resolveBaselineOrigin, type BaselineOriginReader } from "./baseline-origin.ts";
export {
  BASELINE_ARCHIVE_FORMAT,
  BASELINE_ARCHIVE_LIMITS,
  BASELINE_ARCHIVE_VERSION,
  BaselineArchiveError,
  type BaselineManifest,
  type BaselineManifestEntry,
} from "./baseline-archive.ts";
export type { BaselineExportOptions } from "./baseline-export.ts";
export { BaselineTransferModel, type BaselineImportResult } from "./baseline-transfer.ts";
export {
  baselineStatus,
  isBaselineDrifted,
  NO_BASELINE,
  type BaselineStatus,
} from "./baseline-status.ts";
export {
  CaptureAttemptModel,
  emitAttemptLog,
  type AttemptLogRecorder,
  type CaptureAttemptTables,
} from "./capture-attempt.ts";
export { CaptureLogModel, type CaptureLogTables } from "./capture-log.ts";
export {
  attemptRowId,
  CaptureJobModel,
  isTerminalJob,
  parseAttemptRowId,
  TERMINAL_JOB_STATUSES,
  type AttemptClaim,
  type CaptureJobTables,
  type NewCaptureJob,
} from "./capture-job.ts";
export { JobHold, jobHoldOf } from "./job-hold.ts";
export { JobHoldLostError } from "./job-hold-lost.ts";
export { CaptureShardModel, type CaptureShardTables } from "./capture-shard.ts";
export { AiBudgetAlertModel, type AiBudgetAlertTables } from "./ai-budget-alert.ts";
export {
  AiUsageModel,
  type AiCallWindow,
  type AiUsageInput,
  type AiUsageReservation,
  type AiUsageTables,
} from "./ai-usage.ts";
export {
  InsightModel,
  type InsightResultInput,
  type InsightStartInput,
  type InsightStartResult,
  type InsightTables,
} from "./insight.ts";
export {
  BuildModel,
  isPublicBuild,
  type BuildCreateInput,
  type BuildListFilter,
  type BuildSummary,
  type SkippedBuildInput,
} from "./build.ts";
export {
  RECENT_BUILDS_FOR_INHERITED_RATIO,
  averageInheritedRatio,
  type InheritedRatio,
} from "./inherited-ratio.ts";
export type { SupersedeOptions, SupersedingBuild } from "./build-supersede.ts";
export { BuildReviewModel, type BuildReviewTables } from "./build-review.ts";
export {
  deriveReviewStatus,
  latestVerdicts,
  type ReviewStatusInput,
} from "./build-review-status.ts";
export {
  changesetOf,
  computeChangeset,
  findChangesetBaseline,
  type BuildChangeset,
  type Changeset,
  type ChangedComponent,
  type ChangesetComponent,
} from "./changeset.ts";
export {
  assignOwners,
  compileOwnerPattern,
  matchesOwnerPattern,
  ownerRulesText,
  parseOwnerRules,
  readOwnerRules,
  serializeOwnerRules,
  type AssignedOwner,
  type OwnerProblem,
  type OwnerRule,
  type ParsedOwnerRules,
} from "./component-owners.ts";
export { CommentModel, type CommentCreateInput } from "./comment.ts";
export { acceptPendingWithoutWork } from "./review-switch-off.ts";
export {
  componentHistory,
  componentPresence,
  worstStatus,
  type ComponentHistoryRow,
  type ComponentPresence,
} from "./component.ts";
export {
  BuildComponentModel,
  type BuildComponentInput,
  type BuildComponentTables,
} from "./build-component.ts";
export {
  ProjectActivityModel,
  medianOf,
  staleBranchesOf,
  ACTIVITY_BUILD_WINDOW,
  STALE_BASELINE_DAYS,
  UNSTABLE_STORY_LIMIT,
  type BaselineCoverage,
  type CapturePoint,
  type CaptureTrend,
  type StaleBranch,
  type UnstableStory,
} from "./project-activity.ts";
export { ConnectionModel, type ConnectionTables } from "./connections.ts";
export { DesignModel, type DesignTables } from "./design.ts";
export {
  DesignCredentialModel,
  PROJECT_SCOPE,
  type DesignCredentialTables,
} from "./design-credentials.ts";
export { DesignNodeModel, type DesignNodeTables, type RefreshOptions } from "./design-nodes.ts";
export {
  normalizeImportPath,
  resolveDesigns,
  type DesignCredentialStatus,
  type DesignResolution,
  type DesignSource,
} from "./design-resolve.ts";
export {
  credentialDaysLeft,
  designChange,
  designDrift,
  DESIGN_TTL_MS,
  isDesignStale,
  type DesignChange,
  type DesignChangeKind,
  type DesignDrift,
} from "./design-health.ts";
export { LabelModel } from "./label.ts";
export { matchUpstreamStory, PackageUsageModel } from "./usage.ts";
export type { PackageUsageInput, PackageUsageTables, UpstreamStory } from "./usage.ts";
export { MemberModel } from "./member.ts";
export {
  NotificationChannelModel,
  type ChannelValidation,
  type NotificationChannelCreateInput,
  type NotificationChannelTables,
} from "./notification-channel.ts";
export {
  NotificationSubscriptionModel,
  type NotificationSubscriptionInput,
  type NotificationSubscriptionTables,
} from "./notification-subscription.ts";
export {
  PushSubscriptionModel,
  type PushSubscriptionInput,
  type PushSubscriptionTables,
} from "./push-subscription.ts";
export {
  DELIVERY_ERROR_MAX_LENGTH,
  DELIVERY_LOG_RETENTION_DAYS,
  DELIVERY_PAGE_SIZE,
  DeliveryLogModel,
  redactDeliveryError,
  type DeliveryPage,
  type DeliveryRecord,
  type DeliverySummary,
  type DeliveryTarget,
} from "./delivery-log.ts";
export { ProjectModel, type ProjectCreateInput } from "./project.ts";
export type { ProjectCreateOptions, ProjectSettingsInput } from "./project-create-values.ts";
export {
  browsersSchema,
  captureTargetSchema,
  modesAllowlistSchema,
  playTimeoutMsSchema,
  reviewApprovalsSchema,
  storybookUrlTtlSchema,
  viewportsSchema,
} from "./project-fields.ts";
export {
  ShelfDefaultsModel,
  ShelfDefaultsSchema,
  type ShelfDefaults,
  type ShelfDefaultsTables,
} from "./shelf-defaults.ts";
export { ProjectGroupMappingModel } from "./project-group-mapping.ts";
export { SnapshotModel, type SnapshotCreateInput, type SnapshotSummary } from "./snapshot.ts";
export { TokenModel } from "./token.ts";
export { UserModel } from "./user.ts";
export {
  INACTIVE_DAYS,
  UserDirectoryModel,
  type DirectoryCounts,
  type DirectoryPage,
  type DirectoryUser,
  type PendingInvite,
  type UserDirectoryFilter,
} from "./user-directory.ts";
export { WebhookModel, type WebhookCreateInput } from "./webhook.ts";
export {
  probeCredentials,
  reencryptCredentials,
  type CredentialProbe,
  type ReencryptResult,
  type UnreadableCredential,
} from "./credentials.ts";
export {
  anyRepositoryLinkAllowed,
  GIT_LINK_ANY_REPOSITORY_KEY,
  GitRepositoryLinkModel,
  linkOutputsOf,
  type GitLinkChange,
  type GitLinkPins,
  type GitRepositoryLinkInput,
  type GitRepositoryLinkTables,
} from "./git-repository-link.ts";
export { channelKeyOf, connectionHost, linkKeyOf, type LinkKey } from "./git-link-key.ts";
export {
  connectionFits,
  connectionProviderFor,
  GIT_CHANNELS_CLOSED,
  GIT_CHANNELS_STOP_RELEASE,
  listPerProjectGitChannels,
  perProjectGitChannelOf,
  type GitChannelKind,
  type PerProjectGitChannel,
} from "./git-channel.ts";
export {
  GitChannelChangedError,
  replaceChannelWithLink,
  type ChannelReplacement,
} from "./git-channel-move.ts";
export { GitLinkStateError } from "./git-link-state-error.ts";
export {
  CONNECTION_REMOVED_REASON,
  syncConfiguredLinks,
  type GitLinkSyncDeps,
  type GitLinkSyncResult,
} from "./git-link-sync.ts";
export { GitRepositoryTakenError } from "./git-repository-taken-error.ts";
export {
  GitConnectionModel,
  type GitConnection,
  type GitConnectionInput,
  type GitConnectionTables,
} from "./git-connection.ts";
export { GitConnectionInUseError } from "./git-connection-in-use-error.ts";
export { GitConnectionNotFoundError } from "./git-connection-not-found-error.ts";
export { ManagedGitConnectionError } from "./managed-git-connection-error.ts";
export {
  lastPurgeRun,
  recordPurgeRun,
  projectRowCounts,
  projectStorageRows,
  storageTotals,
  sumStorage,
  type LastPurge,
  type ProjectRowCounts,
  type ProjectStorageRow,
  type StorageTotals,
} from "./storage-usage.ts";
export { SiteSettingsModel, type SiteSettingsTables } from "./site-settings.ts";
export {
  GIT_SETUP_STATE_TTL_MS,
  GitSetupStateModel,
  type GitSetupPayload,
  type GitSetupStateTables,
} from "./git-setup-state.ts";
export {
  PUBLIC_ORIGIN_KEY,
  createPublicOriginResolver,
  type PublicOriginOptions,
  type PublicOriginResolver,
  type PublicOriginSource,
  type ResolvedPublicOrigin,
  type StoredPublicOrigin,
} from "./public-origin.ts";
export { SkipSourceRefused } from "./skip-source-refused.ts";
export {
  axeUnavailableNote,
  axeUnavailableReason,
  baselineNote,
  baselineSha,
  BASELINE_SHA_LENGTH,
  isA11yNote,
  parametersNote,
  parametersReason,
  parseList,
} from "./a11y-notes.ts";
export {
  parseTestResults,
  summarizeTests,
  type TestResult,
  type TestSummary,
} from "./test-results.ts";
