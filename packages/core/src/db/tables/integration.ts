import type { GitConnectionProvider, GitRepositoryLinkState } from "../../schema/git-connection.ts";
/**
 * The tables of the built-in integrations (ADR 0049): design links, credentials and nodes, AI
 * insights and usage, and git connections with their repository links, as neutral tables. `@storyshelf/db`
 * generates its boot DDL from them; its adapters still query through the hand-written Drizzle schemas.
 */
import type { InsightKind, InsightStatus } from "../../schema/insight.ts";
import { bool, id, int, key, text, timestamp, type NeutralColumn } from "../columns.ts";
import { defineTable, index, uniqueIndex } from "../define-table.ts";

const projectId = (): NeutralColumn<string, true> =>
  id("project_id").notNull().references("projects", "id", "cascade");
const createdAt = (): NeutralColumn<string, true> => timestamp("created_at").notNull();
const updatedAt = (): NeutralColumn<string, true> => timestamp("updated_at").notNull();

/** A design file linked to a project or one of its story files. */
export const designLinks = defineTable(
  "design_links",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    /** Story file the URL is mapped to; null for a project-level design file link. */
    importPath: key("import_path", 512),
    /** Display label of a project-level link. */
    label: text("label"),
    url: text("url").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  {
    indexes: [
      index("design_links_project_id_idx", ["projectId"]),
      uniqueIndex("design_links_project_import_path_idx", ["projectId", "importPath"]),
    ],
  },
);

/** A project's encrypted token for one design provider. */
export const designCredentials = defineTable(
  "design_credentials",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    /** Provider `metadata.kind`, e.g. `figma`. */
    provider: key("provider", 64).notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    /** Last API outcome: `unknown` | `ok` | `unauthorized` | `forbidden`. */
    status: key("status", 32).notNull().default("unknown"),
    checkedAt: timestamp("checked_at"),
    /** When the credential was set or replaced; drives the rotation clock. */
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  { indexes: [uniqueIndex("design_credentials_project_provider_idx", ["projectId", "provider"])] },
);

/** The last fetched state of one design node. */
export const designNodes = defineTable(
  "design_nodes",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    /** Provider `metadata.kind`. */
    provider: key("provider", 64).notNull(),
    /** Whose access fetched the entry: `""` for the project credential, else a user id. */
    viewerId: key("viewer_id", 128).notNull().default(""),
    fileKey: key("file_key", 128).notNull(),
    /** Provider node id; empty string for a whole-file link. */
    nodeId: key("node_id", 128).notNull().default(""),
    name: text("name"),
    /** File version at fetch time. */
    version: text("version"),
    /** File `lastModified` at fetch time. */
    lastModified: text("last_modified"),
    /** `ok` | `deleted` | `unauthorized` | `forbidden`. */
    state: key("state", 32).notNull().default("ok"),
    /** Storage path of the cached PNG render (node links only); null when none was fetched. */
    renderPath: text("render_path"),
    /** File `version` the cached render was taken at; a newer file version refetches. */
    renderVersion: text("render_version"),
    /** Claim of the last `design:changed` event sent for this node (see `designChange`); null when none. */
    notifiedVersion: text("notified_version"),
    fetchedAt: timestamp("fetched_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  {
    indexes: [
      uniqueIndex("design_nodes_project_file_node_idx", [
        "projectId",
        "provider",
        "viewerId",
        "fileKey",
        "nodeId",
      ]),
    ],
  },
);

/** One AI insight: a build triage or a project health report. */
export const insights = defineTable(
  "insights",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    /** Null for project-health rows. */
    buildId: id("build_id").references("builds", "id", "cascade"),
    kind: key("kind", 32).$type<InsightKind>().notNull(),
    /** Health window key (e.g. `30d`); null for triage rows. */
    windowKey: key("window_key", 64),
    inputHash: key("input_hash", 64).notNull(),
    status: key("status", 32).$type<InsightStatus>().notNull(),
    profile: text("profile").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    verdict: text("verdict"),
    summary: text("summary"),
    result: text("result"),
    errorCode: text("error_code"),
    createdAt: createdAt(),
    startedAt: timestamp("started_at"),
    finishedAt: timestamp("finished_at"),
  },
  {
    indexes: [
      index("insights_project_build_idx", ["projectId", "buildId"]),
      index("insights_created_at_idx", ["createdAt"]),
      uniqueIndex("insights_triage_unique_idx", ["projectId", "buildId", "kind", "inputHash"]),
      uniqueIndex("insights_health_unique_idx", ["projectId", "kind", "windowKey"]),
    ],
  },
);

/** One AI call and the tokens it used. */
export const aiUsage = defineTable(
  "ai_usage",
  {
    id: id("id").primaryKey(),
    insightId: text("insight_id"),
    projectId: projectId(),
    profile: text("profile").notNull(),
    task: text("task").notNull(),
    model: text("model").notNull(),
    inputTokens: int("input_tokens").notNull().default(0),
    outputTokens: int("output_tokens").notNull().default(0),
    estimated: bool("estimated").notNull().default(false),
    images: int("images").notNull().default(0),
    /** `pending` is a reserved call whose provider answer has not arrived yet (zero tokens). */
    status: key("status", 32).$type<"ok" | "failed" | "pending">().notNull(),
    createdAt: createdAt(),
  },
  {
    indexes: [
      index("ai_usage_created_at_idx", ["createdAt"]),
      index("ai_usage_project_created_idx", ["projectId", "createdAt"]),
    ],
  },
);

/** A daily AI budget threshold already alerted on. */
export const aiBudgetAlerts = defineTable("ai_budget_alerts", {
  id: id("id").primaryKey(),
  day: text("day").notNull(),
  threshold: int("threshold").notNull(),
  createdAt: createdAt(),
});

/** A site-wide git host connection (ADR 0049). */
export const gitConnections = defineTable("git_connections", {
  /** Stable id; a connection that comes from configuration keeps the id it is configured with. */
  id: id("id").primaryKey(),
  provider: key("provider", 32).$type<GitConnectionProvider>().notNull(),
  name: key("name", 255).notNull(),
  /** API base of the host (GitHub Enterprise Server, self-managed GitLab); null for the public host. */
  apiBase: text("api_base"),
  /** JSON, never secrets: app id, account, permissions ceiling, token expiry. */
  config: text("config").notNull(),
  /** AES-256-GCM secret (app private key or token); rotated with the other credentials. */
  secretEncrypted: text("secret_encrypted"),
  /** User that created it; null for a configured connection. */
  createdBy: id("created_by"),
  state: key("state", 32).notNull().default("active"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A project's link to one repository through a git connection. */
export const gitRepositoryLinks = defineTable(
  "git_repository_links",
  {
    id: id("id").primaryKey(),
    projectId: projectId(),
    // No foreign key: a configured connection has no row (#1543); the model checks the reference.
    connectionId: id("connection_id").notNull(),
    /** Host of the connection's API, lower case; part of the uniqueness key. */
    host: key("host", 255).notNull(),
    /** Repository owner, lower case. */
    owner: key("owner", 128).notNull(),
    /** Repository name, lower case. */
    repo: key("repo", 128).notNull(),
    /** The host's own repository id, once known. */
    hostRepositoryId: key("host_repository_id", 128),
    /** Status-name prefix; the empty string when the link uses the default. */
    prefix: key("prefix", 64).notNull().default(""),
    state: key("state", 32).$type<GitRepositoryLinkState>().notNull().default("pending"),
    /** Why a link is `refused` or `broken`, as shown to the project. */
    reason: text("reason"),
    /** JSON of what the link posts: storybook status, comment mode, annotations. */
    outputs: text("outputs").notNull().default("{}"),
    /** Cached installation id of a GitHub App connection. */
    installationId: id("installation_id"),
    requestedBy: id("requested_by"),
    approvedBy: id("approved_by"),
    approvedAt: timestamp("approved_at"),
    /** When delivery last posted for this link; null until it has (expand step, ADR 0053). */
    lastDeliveredAt: timestamp("last_delivered_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  {
    indexes: [
      uniqueIndex("git_repository_links_repository_idx", ["host", "owner", "repo", "prefix"]),
      index("git_repository_links_project_id_idx", ["projectId"]),
      index("git_repository_links_connection_id_idx", ["connectionId"]),
    ],
  },
);
