/**
 * The `SHELF_*` names code reads that are not config-file settings, each with why (ADR 0056,
 * decision 2). `coverage.test.ts` fails on a name that is neither here nor in the registry.
 */
import type { NonConfigName } from "./types.ts";

export const NON_CONFIG_NAMES = [
  // The CLI is a client in CI, where the environment is the norm (ADR 0056, decision 8).
  { name: "SHELF_URL", reason: "cli", note: "The server the CLI and MCP server talk to." },
  { name: "SHELF_TOKEN", reason: "cli", note: "The CLI's project token." },
  { name: "SHELF_SLUG", reason: "cli", note: "The CLI's project slug." },
  { name: "SHELF_FULL", reason: "cli", note: "The CLI's full-capture switch." },
  { name: "SHELF_ZIP", reason: "cli", note: "The CLI's prebuilt zip." },
  { name: "SHELF_SKIP_UNCHANGED", reason: "cli", note: "The CLI's skip-unchanged switch." },
  // Switches an operator must flip without a commit.
  { name: "SHELF_LOG_LEVEL", reason: "break-glass", note: "The log level." },
  {
    name: "SHELF_SWITCH_STORIES_VETO",
    reason: "break-glass",
    note: "Turns story switching off for every project (ADR 0052).",
  },
  {
    name: "SHELF_SECRET_MIGRATE",
    reason: "break-glass",
    note: "Re-encrypts credentials under the new secret at boot.",
  },
  {
    name: "SHELF_ALLOW_SERVERLESS",
    reason: "break-glass",
    note: "Allows a runner on a serverless host.",
  },
  // Where the config file is (ADR 0056, decision 3); read from task 2 on.
  { name: "SHELF_SERVER_CONFIG", reason: "config-location", note: "Path of the config file." },
  {
    name: "SHELF_SERVER_CONFIG_JSON",
    reason: "config-location",
    note: "The config file's content, for platforms without file mounts.",
  },
  {
    name: "SHELF_ALLOW_OLD_NAMES",
    reason: "break-glass",
    note: "Boots with a warning while renamed names are set (#1308); removed in the first release of 2027.",
  },
  // The server sets these for its own forked capture child.
  {
    name: "SHELF_CAPTURE_RETRIES",
    reason: "internal",
    note: "The parent's `testing.retries`, passed to the capture child.",
  },
  {
    name: "SHELF_CAPTURE_SHARD_SIZE",
    reason: "internal",
    note: "The parent's `testing.shardSize`, passed to the capture child.",
  },
  { name: "SHELF_ROLE", reason: "internal", note: "Marks the forked capture child." },
  {
    name: "SHELF_BLOCKED_PEERS",
    reason: "test-harness",
    note: "Hides optional peers in the peer-isolation tests.",
  },
  {
    name: "SHELF_RESOLVED_FILE",
    reason: "test-harness",
    note: "Where the peer-isolation tests log resolved modules.",
  },
  {
    name: "SHELF_GATE_ARTIFACTS_DIR",
    reason: "test-harness",
    note: "Where the story-switching gate writes both images of a difference (#1605).",
  },
  { name: "SHELF_BENCH_CORE_ENTRY", reason: "bench", note: "The core build the bench loads." },
  // The Fly demo's own instance (apps/fly-app), not the image.
  { name: "SHELF_ALLOW_NO_AUTH", reason: "demo", note: "Lets the demo run without sign-in." },
  {
    name: "SHELF_DEMO_VIEWER_PASSWORD",
    reason: "demo",
    note: "The demo's read-only viewer password.",
  },
] as const satisfies readonly NonConfigName[];
