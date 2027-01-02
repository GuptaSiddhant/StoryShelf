/**
 * What a build contains and how it was reviewed, as neutral tables: its components, the packages
 * its stories import, its verdicts, and the content-addressed files it uses (ADR 0039).
 */
import type { ReviewVerdict } from "../../types.ts";
import { bigint, id, int, key, text, timestamp, type NeutralColumn } from "../columns.ts";
import { defineTable, index } from "../define-table.ts";

const projectId = (): NeutralColumn<string, true> =>
  id("project_id").notNull().references("projects", "id", "cascade");
const buildId = (): NeutralColumn<string, true> =>
  id("build_id").notNull().references("builds", "id", "cascade");

/** The verdicts on a build; the newest row counts (ADR 0013). */
export const buildReviews = defineTable(
  "build_reviews",
  {
    id: id("id").primaryKey(),
    buildId: buildId(),
    /** The reviewer; null when auth is off or an admin token wrote it. */
    userId: id("user_id").references("users", "id", "cascade"),
    verdict: text("verdict").$type<ReviewVerdict>().notNull(),
    body: text("body"),
    createdAt: timestamp("created_at").notNull(),
  },
  { indexes: [index("build_reviews_build_id_idx", ["buildId"])] },
);

/** One row per component (story file) of a build. */
export const buildComponents = defineTable(
  "build_components",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    buildId: buildId(),
    /** Story file the component's entries come from, without a leading `./`; empty when the index has none. */
    importPath: key("import_path", 512).notNull(),
    title: text("title").notNull(),
    /** Story entries (docs entries are not counted). */
    storyCount: int("story_count").notNull().default(0),
    /** SHA-256 of the component's entries (id, name, type), so two builds compare with one string. */
    hash: text("hash").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  {
    indexes: [
      index("build_components_build_id_idx", ["buildId"]),
      index("build_components_project_import_path_idx", ["projectId", "importPath"]),
    ],
  },
);

/** The packages each story file of a build imports. */
export const buildPackageUsage = defineTable(
  "build_package_usage",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    buildId: buildId(),
    /** Story import path, joined to `snapshots.storyImportPath` at read time. */
    storyImportPath: text("story_import_path").notNull(),
    packageName: text("package_name").notNull(),
    /** First module inside the package the story reaches. */
    modulePath: text("module_path").notNull(),
    /** Installed package version at upload time; null when it could not be resolved. */
    version: text("version"),
    createdAt: timestamp("created_at").notNull(),
  },
  { indexes: [index("build_package_usage_build_id_idx", ["buildId"])] },
);

/**
 * The content-addressed files a build uses. No foreign keys: a row outlives its build until the
 * collector releases it.
 */
export const contentUses = defineTable(
  "content_uses",
  {
    buildId: id("build_id").notNull(),
    contentHash: key("content_hash", 128).notNull(),
    projectId: id("project_id").notNull(),
    createdAt: timestamp("created_at").notNull(),
    /** Bytes of the blob, set when the use is recorded; null for a use recorded before sizes were kept. */
    sizeBytes: bigint("size_bytes"),
    /** Set once, when the build's cleanup released the use; the row is kept for the grace period. */
    releasedAt: timestamp("released_at"),
    /** Set when a collector claimed the hash for deletion; no new use of the hash is admitted. */
    collectingAt: timestamp("collecting_at"),
    /** The collector pass that holds the claim; only it can check, give back or finish the claim. */
    claimToken: id("claim_token"),
  },
  {
    primaryKey: { columns: ["buildId", "contentHash"] },
    indexes: [index("content_uses_hash_idx", ["contentHash"])],
  },
);
