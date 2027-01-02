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

  it("match the core capture rows exactly", () => {
    expectTypeOf<InferRow<typeof captureJobs>>().toEqualTypeOf<CaptureJobRow>();
    expectTypeOf<InferRow<typeof captureAttempts>>().toEqualTypeOf<CaptureAttempt>();
    expectTypeOf<InferRow<typeof captureShards>>().toEqualTypeOf<CaptureShard>();
    expectTypeOf<InferRow<typeof captureLogs>>().toEqualTypeOf<CaptureLog>();
  });

  it("match the core build-content rows exactly", () => {
    expectTypeOf<InferRow<typeof buildReviews>>().toEqualTypeOf<BuildReview>();
    expectTypeOf<InferRow<typeof buildComponents>>().toEqualTypeOf<BuildComponent>();
    expectTypeOf<InferRow<typeof buildPackageUsage>>().toEqualTypeOf<BuildPackageUsage>();
    expectTypeOf<InferRow<typeof contentUses>>().toEqualTypeOf<ContentUse>();
  });

  it("match the core snapshot rows exactly", () => {
    expectTypeOf<InferRow<typeof snapshots>>().toEqualTypeOf<Snapshot>();
    expectTypeOf<InferRow<typeof baselines>>().toEqualTypeOf<Baseline>();
  });

  it("match the core comment row exactly", () => {
    expectTypeOf<InferRow<typeof comments>>().toEqualTypeOf<Comment>();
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

  it("match the core insight and AI usage rows exactly", () => {
    expectTypeOf<InferRow<typeof insights>>().toEqualTypeOf<InsightRow>();
    expectTypeOf<InferRow<typeof aiUsage>>().toEqualTypeOf<AiUsageRow>();
  });

  it("match the core project row exactly", () => {
    expectTypeOf<InferRow<typeof projects>>().toEqualTypeOf<Project>();
  });

  it("match the core user row exactly", () => {
    expectTypeOf<InferRow<typeof users>>().toEqualTypeOf<User>();
  });

  it("match the core build row exactly", () => {
    expectTypeOf<InferRow<typeof builds>>().toEqualTypeOf<Build>();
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
    expect(new Set(names).size).toBe(48);
  });
});
