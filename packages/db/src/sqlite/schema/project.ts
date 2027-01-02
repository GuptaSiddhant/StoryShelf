import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Narrow `projects` table definition. */
export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  gitRepository: text("git_repository"),
  gitDefaultBranch: text("git_default_branch").notNull().default("main"),
  pixelThreshold: real("pixel_threshold").notNull().default(0.1),
  maxDiffRatio: real("max_diff_ratio").notNull().default(0.01),
  publicBranchRegex: text("public_branch_regex"),
  storybookMeta: text("storybook_meta").$type<string | null | undefined>().default(null),
  executePlay: integer("execute_play", { mode: "boolean" }).notNull().default(false),
  playTimeoutMs: integer("play_timeout_ms").notNull().default(10_000),
  runA11y: integer("run_a11y", { mode: "boolean" }).notNull().default(true),
  runTests: integer("run_tests", { mode: "boolean" }).notNull().default(false),
  switchStories: integer("switch_stories", { mode: "boolean" }).notNull().default(false),
  strictEnvironment: integer("strict_environment", { mode: "boolean" }).notNull().default(false),
  detectUnstable: integer("detect_unstable", { mode: "boolean" }).notNull().default(true),
  browser: text("browser").notNull().default("chromium"),
  viewports: text("viewports"),
  browsers: text("browsers"),
  modesAllowlist: text("modes_allowlist"),
  automigrate: integer("automigrate", { mode: "boolean" }).notNull().default(false),
  aiProfile: text("ai_profile"),
  reviewEnabled: integer("review_enabled", { mode: "boolean" }).notNull().default(true),
  reviewApprovals: integer("review_approvals").notNull().default(1),
  requireVerifiedDefault: integer("require_verified_default", { mode: "boolean" })
    .notNull()
    .default(true),
  storybookUrlTtlSeconds: integer("storybook_url_ttl_seconds"),
  componentOwners: text("component_owners"),
  cancelSuperseded: integer("cancel_superseded", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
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
  runA11y: boolean;
  runTests: boolean;
  switchStories: boolean;
  strictEnvironment: boolean;
  detectUnstable: boolean;
  browser: string;
  viewports: string | null;
  browsers: string | null;
  modesAllowlist: string | null;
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
