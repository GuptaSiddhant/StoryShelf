/**
 * Captured snapshots, the baselines they are compared against, and the review comments on
 * them, as neutral tables. `@storyshelf/db` generates its boot DDL from them; its adapters
 * still query through the hand-written Drizzle schemas.
 */
import type { CommentKind, SnapshotStatus } from "../../types.ts";
import { bool, double, id, int, key, text, timestamp, type NeutralColumn } from "../columns.ts";
import { defineTable, index, uniqueIndex } from "../define-table.ts";

const projectId = (): NeutralColumn<string, true> =>
  id("project_id").notNull().references("projects", "id", "cascade");
const buildId = (): NeutralColumn<string, true> =>
  id("build_id").notNull().references("builds", "id", "cascade");
const storyId = (): NeutralColumn<string, true> => key("story_id", 255).notNull();
const viewportName = (): NeutralColumn<string, true, true> =>
  key("viewport_name", 64).notNull().default("desktop");
const browser = (): NeutralColumn<string, true, true> =>
  key("browser", 64).notNull().default("chromium");

/** One rendered story at one viewport and browser in one build. */
export const snapshots = defineTable(
  "snapshots",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    buildId: buildId(),
    storyId: storyId(),
    storyName: text("story_name").notNull(),
    storyTitle: text("story_title").notNull(),
    storyImportPath: key("story_import_path", 512),
    /** Figma URL declared by the story at capture time; null when none. */
    designUrl: text("design_url"),
    viewportName: viewportName(),
    viewportWidth: int("viewport_width").notNull().default(1280),
    viewportHeight: int("viewport_height").notNull().default(720),
    screenshotPath: text("screenshot_path").notNull(),
    diffPath: text("diff_path"),
    diffPixels: int("diff_pixels"),
    diffRatio: double("diff_ratio"),
    diffPassed: bool("diff_passed"),
    status: key("status", 32).$type<SnapshotStatus>().notNull().default("pending"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at"),
    infraHash: text("infra_hash"),
    /** JSON `EnvironmentChange` when the capture environment differed from the baseline and the snapshot was accepted as a migration. */
    envChange: text("env_change"),
    /** True when inherited unchanged from the baseline without rendering. */
    inherited: bool("inherited").notNull().default(false),
    /** Baseline row the diff was computed against (null: no baseline, or legacy row). */
    baselineId: id("baseline_id"),
    /** That baseline's `updatedAt` at diff time; compared on approval to detect drift. */
    baselineVersion: text("baseline_version"),
    /** Build that rendered the screenshot; inherited captures carry the original source. */
    sourceBuildId: text("source_build_id"),
    /** Frozen comparison image and metadata, owned by this snapshot’s build. */
    comparisonImagePath: text("comparison_image_path"),
    comparisonMetadata: text("comparison_metadata"),
    /** Resolved mode definition (JSON) — display/capture only; identity is `viewportName`. */
    mode: key("mode", 64),
    /** Engine the image was captured with. */
    browser: browser(),
    /** Milliseconds the renderer spent on this capture; null when it reported none or nothing rendered. */
    durationMs: int("duration_ms"),
    /** JSON array of the axe violations found on this capture (never blocking); null when none or not checked. */
    a11yViolations: text("a11y_violations"),
    /**
     * Whether a second render of this changed snapshot differed from the first (a likely flaky story):
     * true = it did, false = it matched, null = not re-rendered. Advisory; never changes the status.
     */
    unstable: bool("unstable"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  {
    indexes: [
      uniqueIndex("snapshots_build_story_mode_browser_idx", [
        "buildId",
        "storyId",
        "viewportName",
        "browser",
      ]),
      index("snapshots_build_id_idx", ["buildId"]),
      index("snapshots_project_import_path_idx", ["projectId", "storyImportPath"]),
      index("snapshots_project_story_mode_idx", [
        "projectId",
        "storyId",
        "viewportName",
        "browser",
      ]),
    ],
  },
);

/** The accepted image of a story per branch, viewport and browser (ADR 0039). */
export const baselines = defineTable(
  "baselines",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    storyId: storyId(),
    viewportName: viewportName(),
    branch: key("branch", 255).notNull(),
    snapshotId: id("snapshot_id"),
    /** Build that actually rendered this image; null for unknown or imported origins. */
    sourceBuildId: text("source_build_id"),
    screenshotPath: text("screenshot_path").notNull(),
    infraHash: text("infra_hash"),
    /** JSON `Fingerprint` behind `infraHash`; null on baselines recorded before fingerprints. */
    fingerprint: text("fingerprint"),
    /** Resolved mode definition (JSON) — display/capture only; identity is `viewportName`. */
    mode: key("mode", 64),
    /** Engine the image was captured with. */
    browser: browser(),
    /**
     * The image the last environment migration replaced (ADR 0038): one per baseline, kept until the
     * next migration replaces it or the baseline is deleted. Null when no migration kept one.
     */
    previousScreenshotPath: text("previous_screenshot_path"),
    /** The fingerprint `previousScreenshotPath` was accepted with, as it was stored. */
    previousFingerprint: text("previous_fingerprint"),
    /** The snapshot behind the previous image; it may be gone. */
    previousSnapshotId: id("previous_snapshot_id"),
    /** The build that rendered the previous image. A record, not a pin: the build may be purged. */
    previousSourceBuildId: text("previous_source_build_id"),
    /** When the environment migration replaced the previous image. */
    environmentMigratedAt: timestamp("environment_migrated_at"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  {
    indexes: [
      uniqueIndex("baselines_project_story_mode_browser_branch_idx", [
        "projectId",
        "storyId",
        "viewportName",
        "browser",
        "branch",
      ]),
      index("baselines_project_story_idx", ["projectId", "storyId"]),
    ],
  },
);

/** A comment anchored to exactly one of a build, a story or a snapshot. */
export const comments = defineTable(
  "comments",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    buildId: buildId(),
    snapshotId: id("snapshot_id").references("snapshots", "id", "cascade"),
    userId: id("user_id").references("users", "id", "cascade"),
    body: text("body").notNull(),
    parentId: text("parent_id"),
    resolved: bool("resolved").notNull().default(false),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    /** Storybook story id of a story-anchored comment (ADR 0013, decision 2); null otherwise. */
    storyId: text("story_id"),
    /**
     * JSON array of `{ userId, handle }` for the project members the body mentions with `@handle`
     * (resolved when the comment was posted; null when none). Ids, not names, so a rename keeps the
     * mention; `handle` is the text as typed, to find it again in the body.
     */
    mentions: text("mentions"),
    /** `change_request` marks a comment the build's author is asked to address; default `comment`. */
    kind: key("kind", 32).$type<CommentKind>().notNull().default("comment"),
    /** When a change request was marked resolved; null while open or for a plain comment. */
    resolvedAt: timestamp("resolved_at"),
    /** User who resolved it (null for an anonymous instance or while open). */
    resolvedBy: id("resolved_by"),
  },
  { indexes: [index("comments_build_id_idx", ["buildId"])] },
);
