import type { InferRow } from "../db/define-table.ts";
import type { gitConnections, gitRepositoryLinks } from "../db/tables/integration.ts";
/**
 * Row types of `git_connections` and `git_repository_links` (epic #1117): one credential per git
 * host account, and the repositories a project links through it.
 */

/** How a connection authenticates against its host. */
export type GitConnectionProvider = "github-app" | "gitlab-token";

/** A connection declared in configuration; links refer to it by `id` across restarts. */
export interface ConfiguredGitConnection {
  readonly id: string;
  readonly provider: GitConnectionProvider;
  readonly name: string;
  /** API base for a GitHub Enterprise Server App or a GitLab host; null for api.github.com. */
  readonly apiBase: string | null;
  /** Non-secret settings: app id, permission ceiling, token expiry. */
  readonly config: Readonly<Record<string, unknown>>;
  /** The private key or token; never serialized. */
  readonly readSecret: () => string;
}

/** A configured or operator-created connection to a git host. */
export interface GitConnectionRow extends InferRow<typeof gitConnections> {}

/** Where a repository link stands. */
export type GitRepositoryLinkState = "pending" | "approved" | "refused" | "broken";

/** A project's link to one repository (and status prefix) through a connection. */
export interface GitRepositoryLinkRow extends InferRow<typeof gitRepositoryLinks> {}
