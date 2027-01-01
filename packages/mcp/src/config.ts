import { readSetting } from "@storyshelf/common/settings";

/** Resolved connection settings for the MCP server. */
export interface McpConfig {
  /** StoryShelf server base URL (no trailing slash). */
  url: string;
  /** API token (project CI token, member token, or admin token). Optional over HTTP. */
  token?: string;
  /** Default project slug used when a tool call omits `project`. */
  slug?: string;
}

/** The one stderr line when no server URL is set; names both ways to give it and where to start. */
export const MISSING_URL_MESSAGE =
  "storyshelf-mcp: SHELF_URL is not set. Set SHELF_URL or pass --url (run `storyshelf-mcp init` to set up a project).";

/**
 * Read the connection from the environment (same variables as the CLI:
 * `SHELF_URL`, `SHELF_TOKEN`, `SHELF_SLUG`).
 *
 * @throws When no server URL is configured.
 */
export function resolveConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<McpConfig> = {},
): McpConfig {
  const url = overrides.url ?? readSetting(env, "SHELF_URL");
  if (!url) {
    throw new Error(MISSING_URL_MESSAGE);
  }
  const token = overrides.token ?? readSetting(env, "SHELF_TOKEN");
  const slug = overrides.slug ?? readSetting(env, "SHELF_SLUG");
  return {
    url: url.replace(/\/+$/u, ""),
    ...(token ? { token } : {}),
    ...(slug ? { slug } : {}),
  };
}
