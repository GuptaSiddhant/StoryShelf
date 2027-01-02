import { boolean, doublePrecision, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** Narrow `projects` table definition. */
export const projects = pgTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  gitRepository: text("git_repository"),
  gitDefaultBranch: text("git_default_branch").notNull().default("main"),
  pixelThreshold: doublePrecision("pixel_threshold").notNull().default(0.1),
  maxDiffRatio: doublePrecision("max_diff_ratio").notNull().default(0.01),
  publicBranchRegex: text("public_branch_regex"),
  storybookMeta: text("storybook_meta").$type<string | null | undefined>().default(null),
  executePlay: boolean("execute_play").notNull().default(false),
  playTimeoutMs: integer("play_timeout_ms").notNull().default(10_000),
  runA11y: boolean("run_a11y").notNull().default(true),
  runTests: boolean("run_tests").notNull().default(false),
  switchStories: boolean("switch_stories").notNull().default(false),
  strictEnvironment: boolean("strict_environment").notNull().default(false),
  detectUnstable: boolean("detect_unstable").notNull().default(true),
  browser: text("browser").notNull().default("chromium"),
  viewports: text("viewports"),
  browsers: text("browsers"),
  modesAllowlist: text("modes_allowlist"),
  automigrate: boolean("automigrate").notNull().default(false),
  aiProfile: text("ai_profile"),
  reviewEnabled: boolean("review_enabled").notNull().default(true),
  reviewApprovals: integer("review_approvals").notNull().default(1),
  requireVerifiedDefault: boolean("require_verified_default").notNull().default(true),
  storybookUrlTtlSeconds: integer("storybook_url_ttl_seconds"),
  componentOwners: text("component_owners"),
  cancelSuperseded: boolean("cancel_superseded").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
});

/** A project row. */
export interface Project {
  id: string;
  name: string;
  slug: string;
  gitRepository: string | null;
  gitDefaultBranch: string;
  pixelThreshold: number;
  maxDiffRatio: number;
  publicBranchRegex: string | null;
  storybookMeta: string | null | undefined;
  executePlay: boolean;
  playTimeoutMs: number;
  runA11y?: boolean;
  runTests?: boolean;
  switchStories?: boolean;
  strictEnvironment?: boolean;
  detectUnstable?: boolean;
  browser?: string;
  viewports?: string | null;
  browsers?: string | null;
  modesAllowlist?: string | null;
  automigrate: boolean;
  aiProfile: string | null;
  reviewEnabled: boolean;
  reviewApprovals: number;
  requireVerifiedDefault: boolean;
  storybookUrlTtlSeconds: number | null;
  componentOwners: string | null;
  cancelSuperseded: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Storybook metadata synced from a project's published Storybook. */
export interface StorybookMeta {
  framework?: { name?: string; options?: unknown };
  addons?: string[];
  storiesGlobs?: string[];
  staticDirs?: string[];
  packagePath?: string;
  previewParameters?: Record<string, unknown>;
}
