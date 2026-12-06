import { effectiveSettings } from "@storyshelf/core/config";
import type { ServerConfigView } from "../pages/admin-server-config.tsx";
import type { IntegrationsView } from "../pages/admin-system-integrations.tsx";
import type { AdminSystemData } from "../pages/admin-system.tsx";
import type { HealthReport } from "../routers/health-report.ts";

/** Fixtures for the System section stories (Overview, Server, Capture). */
export const healthyStatuses: HealthReport["statuses"] = [
  { id: "telemetry", label: "Telemetry export", value: "off", tone: "off" },
  {
    id: "image-engine",
    label: "Image engine",
    value: "sharp",
    tone: "ok",
    detail: "3 diff workers",
  },
  {
    id: "public-origin",
    label: "Public origin",
    value: "confirmed",
    tone: "ok",
    detail: "https://shelf.example.com (config)",
  },
  { id: "hosting", label: "Storybook hosting", value: "trusted", tone: "ok" },
];

export const report = (status: HealthReport["status"], failing = false): HealthReport => ({
  status,
  uptimeSecs: 273_600,
  version: "0.8.0",
  adapters: [
    {
      category: "database",
      kind: "sqlite",
      name: "SQLite",
      version: "0.8.0",
      hasLifecycle: true,
      state: failing ? "failed" : "ok",
      latencyMs: 2,
      ...(failing ? { detail: "database is locked" } : {}),
    },
    {
      category: "storage",
      kind: "local",
      name: "Local disk",
      version: "0.8.0",
      hasLifecycle: false,
      state: "ok",
    },
    {
      category: "runner",
      kind: "playwright",
      name: "Playwright",
      version: "0.8.0",
      hasLifecycle: true,
      state: status === "starting" ? "starting" : "ok",
    },
  ],
  statuses: healthyStatuses,
});

export const withDependencies = (aiState: "ok" | "failed"): HealthReport => {
  const base = report("ok");
  return {
    ...base,
    status: aiState === "ok" ? "ok" : "degraded",
    adapters: [
      ...base.adapters,
      {
        category: "ai",
        kind: "ai",
        name: "AI",
        version: "0.20.0",
        hasLifecycle: true,
        state: aiState,
        latencyMs: 1,
        ...(aiState === "failed"
          ? { detail: "unsupported model specification: acme-model-1" }
          : {}),
      },
      {
        category: "auth",
        kind: "oidc",
        name: "Keycloak",
        version: "",
        hasLifecycle: true,
        state: "ok",
        latencyMs: 84,
        detail: "discovery reachable at https://id.example.com",
      },
    ],
  };
};

export const adminData = (overrides: Partial<AdminSystemData> = {}): AdminSystemData => ({
  report: report("ok"),
  authEnabled: true,
  config: {
    purgeTtlDays: 90,
    branchTtlDays: 30,
    publishedBaseDomain: "shelf.example.com",
    maxUploadBytes: 524_288_000,
  },
  authMethods: ["Password", "GitHub"],
  testing: true,
  ...overrides,
});

export const integrationStatuses: IntegrationsView["statuses"] = [
  { group: "notifiers", kind: "github", name: "GitHub", state: "available" },
  { group: "notifiers", kind: "gitlab", name: "GitLab", state: "available" },
  {
    group: "notifiers",
    kind: "email",
    name: "Email",
    state: "unavailable",
    reason: "Email has no transport: set SHELF_SMTP_HOST and SHELF_SMTP_FROM or configure a sender",
  },
  { group: "notifiers", kind: "slack-webhook", name: "Slack", state: "available" },
  {
    group: "notifiers",
    kind: "teams-workflow",
    name: "Microsoft Teams",
    state: "disabled",
    reason: "Turned off by the operator",
  },
  { group: "design", kind: "figma", name: "Figma", state: "available" },
];

/** Version and upgrade states for the Server and Overview stories (#1525). */
export const versionViews = {
  current: {
    running: "0.8.0",
    release: { state: "current", latest: "0.8.0", newer: [], minorsBehind: 0 },
    schema: { recorded: "0.8.0", decision: "migrate" },
  },
  patchBehind: {
    running: "0.8.0",
    release: { state: "behind", latest: "0.8.2", newer: ["0.8.1", "0.8.2"], minorsBehind: 0 },
    schema: { recorded: "0.8.0", decision: "migrate" },
  },
  minorsBehind: {
    running: "0.6.1",
    release: {
      state: "behind",
      latest: "0.8.2",
      newer: ["0.6.2", "0.7.0", "0.7.1", "0.8.0", "0.8.1", "0.8.2"],
      minorsBehind: 2,
    },
    schema: { recorded: "0.6.1", decision: "migrate" },
  },
  lookupOff: {
    running: "0.8.0",
    release: { state: "unknown", reason: "off" },
    schema: { recorded: "0.8.0", decision: "migrate" },
  },
  lookupFailed: {
    running: "0.8.0",
    release: { state: "unknown", reason: "unavailable" },
    schema: { recorded: "0.9.0", decision: "skip" },
  },
} as const satisfies Record<string, NonNullable<AdminSystemData["version"]>>;

/** The Configuration card's data: a file setting, an env setting, a set secret and defaults. */
export const configurationView = (secretSet = true): ServerConfigView => ({
  location: "/app/config/storyshelf.server.jsonc",
  settings: effectiveSettings(
    { publicBaseUrl: "https://shelf.example.com", retention: { purgeTtlDays: 45 } },
    {
      SHELF_MAX_UPLOAD_BYTES: "500MB",
      ...(secretSet ? { SHELF_SECRET: "story-fixture-secret-value" } : {}),
    },
  ),
});
