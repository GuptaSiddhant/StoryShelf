/**
 * The neutral tables against the core row types (ADR 0041 decision 2): `LabelType` and
 * `BuildLabel` match exactly; `User` and `Build` differ only as listed, which task 3 resolves by
 * deriving the core types from these tables.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import type { Baseline } from "../../schema/baseline.ts";
import type { BuildComponent } from "../../schema/build-component.ts";
import type { BuildReview } from "../../schema/build-review.ts";
import type { Build } from "../../schema/build.ts";
import type { CaptureAttempt, CaptureLog } from "../../schema/capture-attempt.ts";
import type { CaptureJobRow } from "../../schema/capture-job.ts";
import type { CaptureShard } from "../../schema/capture-shard.ts";
import type { Comment } from "../../schema/comment.ts";
import type { UserConnection } from "../../schema/connection.ts";
import type { ContentUse } from "../../schema/content-use.ts";
import type { DeliveryLogRow } from "../../schema/delivery-log.ts";
import type { DesignCredential, DesignLink, DesignNode } from "../../schema/design.ts";
import type { GitConnectionRow, GitRepositoryLinkRow } from "../../schema/git-connection.ts";
import type { AiBudgetAlertRow, AiUsageRow, InsightRow } from "../../schema/insight.ts";
import type { BuildLabel, LabelType } from "../../schema/label.ts";
import type { ProjectMember } from "../../schema/member.ts";
import type { ProjectGroupMapping } from "../../schema/project-group-mapping.ts";
import type { Project } from "../../schema/project.ts";
import type { PushSubscriptionRow } from "../../schema/push.ts";
import type { SchemaMeta } from "../../schema/schema-meta.ts";
import type { ShelfDefaultsRow } from "../../schema/shelf-defaults.ts";
import type { SiteSetting } from "../../schema/site-setting.ts";
import type { Snapshot } from "../../schema/snapshot.ts";
import type { Token } from "../../schema/token.ts";
import type { BuildPackageUsage, ProjectLink } from "../../schema/usage.ts";
import type { User } from "../../schema/user.ts";
import type { Webhook } from "../../schema/webhook.ts";
import type { InferRow } from "../define-table.ts";
import type {
  aiBudgetAlerts,
  aiUsage,
  baselines,
  buildComponents,
  builds,
  buildLabels,
  buildPackageUsage,
  buildReviews,
  captureAttempts,
  captureJobs,
  captureLogs,
  captureShards,
  comments,
  contentUses,
  designCredentials,
  designLinks,
  designNodes,
  gitConnections,
  gitRepositoryLinks,
  insights,
  labelTypes,
  projectGroupMappings,
  projectLinks,
  projectMembers,
  projects,
  deliveryLog,
  pushSubscriptions,
  schemaMeta,
  shelfDefaults,
  siteSettings,
  snapshots,
  tokens,
  userConnections,
  users,
  webhooks,
} from "./index.ts";
import { NEUTRAL_TABLES } from "./index.ts";

describe("spike tables", () => {
  it("match the core label rows exactly", () => {
    expectTypeOf<InferRow<typeof labelTypes>>().toEqualTypeOf<LabelType>();
    expectTypeOf<InferRow<typeof buildLabels>>().toEqualTypeOf<BuildLabel>();
  });

  it("match the core project-membership rows exactly", () => {
    expectTypeOf<InferRow<typeof projectMembers>>().toEqualTypeOf<ProjectMember>();
    expectTypeOf<InferRow<typeof projectGroupMappings>>().toEqualTypeOf<ProjectGroupMapping>();
    expectTypeOf<InferRow<typeof projectLinks>>().toEqualTypeOf<ProjectLink>();
  });

  it("match the core settings, token, connection and webhook rows exactly", () => {
    expectTypeOf<InferRow<typeof shelfDefaults>>().toEqualTypeOf<ShelfDefaultsRow>();
    expectTypeOf<InferRow<typeof siteSettings>>().toEqualTypeOf<SiteSetting>();
    expectTypeOf<InferRow<typeof schemaMeta>>().toEqualTypeOf<SchemaMeta>();
    expectTypeOf<InferRow<typeof tokens>>().toEqualTypeOf<Token>();
    expectTypeOf<InferRow<typeof userConnections>>().toEqualTypeOf<UserConnection>();
    expectTypeOf<InferRow<typeof webhooks>>().toEqualTypeOf<Webhook>();
  });

  it("match the core capture rows, the log level apart", () => {
    expectTypeOf<InferRow<typeof captureJobs>>().toEqualTypeOf<CaptureJobRow>();
    expectTypeOf<InferRow<typeof captureAttempts>>().toEqualTypeOf<CaptureAttempt>();
    expectTypeOf<InferRow<typeof captureShards>>().toEqualTypeOf<CaptureShard>();
    // `CaptureLog` narrows `level` to `CaptureLogLevel`; the Drizzle schemas read it as `string`.
    type Log = InferRow<typeof captureLogs>;
    expectTypeOf<Omit<Log, "level">>().toEqualTypeOf<Omit<CaptureLog, "level">>();
    expectTypeOf<Log["level"]>().toEqualTypeOf<string>();
  });

  it("match the core build-content rows exactly", () => {
    expectTypeOf<InferRow<typeof buildReviews>>().toEqualTypeOf<BuildReview>();
    expectTypeOf<InferRow<typeof buildComponents>>().toEqualTypeOf<BuildComponent>();
    expectTypeOf<InferRow<typeof buildPackageUsage>>().toEqualTypeOf<BuildPackageUsage>();
    expectTypeOf<InferRow<typeof contentUses>>().toEqualTypeOf<ContentUse>();
  });

  it("match the core snapshot rows once their optional fields are required", () => {
    // `Snapshot` and `Baseline` mark columns optional that every dialect always returns.
    expectTypeOf<InferRow<typeof snapshots>>().toEqualTypeOf<Required<Snapshot>>();
    expectTypeOf<InferRow<typeof baselines>>().toEqualTypeOf<Required<Baseline>>();
  });

  it("match the core comment row apart from mentions and kind", () => {
    // `Comment` marks `mentions` optional and narrows `kind` to `CommentKind`; the Drizzle
    // schemas read it as `string`.
    type Row = InferRow<typeof comments>;
    expectTypeOf<Omit<Row, "kind">>().toEqualTypeOf<Required<Omit<Comment, "kind">>>();
    expectTypeOf<Row["kind"]>().toEqualTypeOf<string>();
  });

  it("match the core design, budget alert and git rows", () => {
    expectTypeOf<InferRow<typeof designLinks>>().toEqualTypeOf<DesignLink>();
    expectTypeOf<InferRow<typeof designCredentials>>().toEqualTypeOf<DesignCredential>();
    expectTypeOf<InferRow<typeof designNodes>>().toEqualTypeOf<DesignNode>();
    expectTypeOf<InferRow<typeof aiBudgetAlerts>>().toEqualTypeOf<AiBudgetAlertRow>();
    expectTypeOf<InferRow<typeof gitConnections>>().toEqualTypeOf<GitConnectionRow>();
    expectTypeOf<InferRow<typeof gitRepositoryLinks>>().toEqualTypeOf<GitRepositoryLinkRow>();
  });

  it("match the core push subscription row exactly", () => {
    expectTypeOf<InferRow<typeof pushSubscriptions>>().toEqualTypeOf<PushSubscriptionRow>();
  });

  it("match the core delivery log row exactly", () => {
    expectTypeOf<InferRow<typeof deliveryLog>>().toEqualTypeOf<DeliveryLogRow>();
  });

  it("match the core insight and AI usage rows apart from kind and status", () => {
    // `InsightRow` narrows `kind` and `status`, and `AiUsageRow` narrows `status`; the Drizzle
    // schemas read them as `string`.
    type Insight = InferRow<typeof insights>;
    type Usage = InferRow<typeof aiUsage>;
    expectTypeOf<Omit<Insight, "kind" | "status">>().toEqualTypeOf<
      Omit<InsightRow, "kind" | "status">
    >();
    expectTypeOf<Insight["kind"]>().toEqualTypeOf<string>();
    expectTypeOf<Insight["status"]>().toEqualTypeOf<string>();
    expectTypeOf<Omit<Usage, "status">>().toEqualTypeOf<Omit<AiUsageRow, "status">>();
    expectTypeOf<Usage["status"]>().toEqualTypeOf<string>();
  });

  it("match the core project row apart from storybook_meta", () => {
    // `Project` marks fourteen columns optional that every dialect always returns, and reads
    // `storybookMeta` as `string | null | undefined` (the Drizzle schemas' `$type`); the column is
    // plain nullable text.
    type Row = InferRow<typeof projects>;
    expectTypeOf<Omit<Row, "storybookMeta">>().toEqualTypeOf<
      Required<Omit<Project, "storybookMeta">>
    >();
    expectTypeOf<Row["storybookMeta"]>().toEqualTypeOf<string | null>();
  });

  it("match the core user row once its optional fields are required", () => {
    // `User` marks four columns optional (`passwordHash?` …) that every dialect always returns.
    expectTypeOf<InferRow<typeof users>>().toEqualTypeOf<Required<User>>();
  });

  it("match the core build row apart from retention_state and branch_verified", () => {
    // `Build` has no `retentionState`, marks ten columns optional, and narrows `branchVerified`
    // to `BranchVerification`, which the Drizzle schemas read as `string`.
    type Row = InferRow<typeof builds>;
    expectTypeOf<Omit<Row, "retentionState" | "branchVerified">>().toEqualTypeOf<
      Required<Omit<Build, "branchVerified">>
    >();
    expectTypeOf<Row["branchVerified"]>().toEqualTypeOf<string | null>();
  });

  it("list every table parents first", () => {
    const names = NEUTRAL_TABLES.map((table) => table.name);
    expect(names.indexOf("builds")).toBeLessThan(names.indexOf("build_labels"));
    expect(names.indexOf("users")).toBeLessThan(names.indexOf("builds"));
    expect(names.indexOf("projects")).toBe(0);
    expect(names.indexOf("users")).toBeLessThan(names.indexOf("project_members"));
    expect(names.indexOf("users")).toBeLessThan(names.indexOf("user_invite_tokens"));
    expect(names.indexOf("user")).toBeLessThan(names.indexOf("session"));
    expect(names.indexOf("user")).toBeLessThan(names.indexOf("ssoProvider"));
    expect(names.indexOf("capture_attempts")).toBeLessThan(names.indexOf("capture_logs"));
    expect(names.indexOf("snapshots")).toBeLessThan(names.indexOf("comments"));
    expect(names.indexOf("users")).toBeLessThan(names.indexOf("push_subscriptions"));
    expect(new Set(names).size).toBe(47);
  });
});
