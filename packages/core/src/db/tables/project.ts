/**
 * `projects` and the tables that only hang off it (members, group mappings, links), as neutral
 * tables. `@storyshelf/db` generates its boot DDL from them; its adapters still query through the
 * hand-written Drizzle schemas.
 */
import type { ProjectRole } from "../../types.ts";
import { bool, double, id, int, key, text, timestamp } from "../columns.ts";
import { defineTable, uniqueIndex } from "../define-table.ts";

export const projects = defineTable("projects", {
  id: id("id").primaryKey(),
  name: text("name").notNull(),
  slug: key("slug", 255).notNull().unique(),
  gitRepository: text("git_repository"),
  gitDefaultBranch: key("git_default_branch", 255).notNull().default("main"),
  pixelThreshold: double("pixel_threshold").notNull().default(0.1),
  maxDiffRatio: double("max_diff_ratio").notNull().default(0.01),
  publicBranchRegex: text("public_branch_regex"),
  storybookMeta: text("storybook_meta"),
  executePlay: bool("execute_play").notNull().default(false),
  playTimeoutMs: int("play_timeout_ms").notNull().default(10_000),
  /** Run axe accessibility checks during capture; on by default (annotations never block). */
  runA11y: bool("run_a11y").notNull().default(true),
  /**
   * Run the Storybook 10 `.test()` entries as interaction tests during capture (ADR 0004,
   * decision 11); off by default because it changes what a build contains.
   */
  runTests: bool("run_tests").notNull().default(false),
  /**
   * Render a session's stories in one loaded page (ADR 0052, decision 2); off by default and
   * subject to the operator veto (`switchStoriesAllowed`).
   */
  switchStories: bool("switch_stories").notNull().default(false),
  /**
   * A known environment mismatch on a feature branch fails the `testing` check, whatever the review
   * says (ADR 0038); off by default, where it is only a warning.
   */
  strictEnvironment: bool("strict_environment").notNull().default(false),
  /** Re-render a changed snapshot once and flag it when the two renders differ; on by default. */
  detectUnstable: bool("detect_unstable").notNull().default(true),
  browser: key("browser", 64).notNull().default("chromium"),
  viewports: text("viewports"),
  /** JSON list of browsers to capture (null: legacy single `browser`). */
  browsers: text("browsers"),
  /** JSON list of mode names to capture (null: all declared modes). */
  modesAllowlist: text("modes_allowlist"),
  automigrate: bool("automigrate").notNull().default(false),
  /** AI profile gate: null = AI off for this project; otherwise a profile name. */
  aiProfile: text("ai_profile"),
  /** Review is on for this project (ADR 0013, decision 1); the column defaults to true. */
  reviewEnabled: bool("review_enabled").notNull().default(true),
  /** Approvals a build needs when `testing` is off (ADR 0013, decision 3); default 1. */
  reviewApprovals: int("review_approvals").notNull().default(1),
  /**
   * A build claiming the default branch counts as one only once a git channel confirmed the commit
   * is on it (ADR 0009, amendment 2026-11-13); the column defaults to true. Off, a claim no channel
   * can check counts as before and is shown as unverified.
   */
  requireVerifiedDefault: bool("require_verified_default").notNull().default(true),
  /**
   * Lifetime in seconds of the signed Storybook URLs of this project's renders (ADR 0007,
   * decision 5); null derives it from the build's stories.
   */
  storybookUrlTtlSeconds: int("storybook_url_ttl_seconds"),
  /** JSON `OwnerRule[]` mapping story-file globs to member user ids (#465); null when none. */
  componentOwners: text("component_owners"),
  /** Cancel a branch's builds a newer commit supersedes (ADR 0045); the column defaults to true. */
  cancelSuperseded: bool("cancel_superseded").notNull().default(true),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

export const projectMembers = defineTable(
  "project_members",
  {
    id: id("id").primaryKey(),
    projectId: id("project_id").notNull().references("projects", "id", "cascade"),
    userId: id("user_id").notNull().references("users", "id", "cascade"),
    role: key("role", 32).$type<ProjectRole>().notNull().default("viewer"),
    /** Provenance: `manual` grants vs `oidc:<group>` synced grants. */
    source: key("source", 32).notNull().default("manual"),
    createdAt: timestamp("created_at").notNull(),
  },
  { indexes: [uniqueIndex("project_members_project_user_idx", ["projectId", "userId"])] },
);

export const projectGroupMappings = defineTable(
  "project_group_mappings",
  {
    id: id("id").primaryKey(),
    projectId: id("project_id").notNull().references("projects", "id", "cascade"),
    groupName: key("group_name", 255).notNull(),
    role: key("role", 32).$type<ProjectRole>().notNull().default("viewer"),
    createdAt: timestamp("created_at").notNull(),
  },
  {
    indexes: [uniqueIndex("project_group_mappings_project_group_idx", ["projectId", "groupName"])],
  },
);

export const projectLinks = defineTable(
  "project_links",
  {
    id: id("id").primaryKey(),
    /** Project that consumes the package (the app). */
    downstreamId: id("downstream_id").notNull().references("projects", "id", "cascade"),
    /** Project whose Storybook publishes the package's components (the design system). */
    upstreamId: id("upstream_id").notNull().references("projects", "id", "cascade"),
    packageName: key("package_name", 255).notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  {
    indexes: [uniqueIndex("project_links_downstream_package_idx", ["downstreamId", "packageName"])],
  },
);
