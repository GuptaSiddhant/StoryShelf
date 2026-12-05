import { describe, expect, it } from "vitest";
import type { Answers } from "./answers.ts";
import { generateServer } from "./codegen.ts";

function answers(overrides: Partial<Answers> = {}): Answers {
  return {
    name: "my-server",
    dir: "./my-server",
    database: "sqlite",
    storage: "local",
    auth: "none",
    git: "none",
    docker: false,
    ...overrides,
  };
}

function server(overrides: Partial<Answers> = {}): string {
  return generateServer(answers(overrides));
}

describe("generateServer", () => {
  it("keeps the default output lean: no notifications, no observability, no auth", () => {
    const code = server();
    expect(code).not.toContain("notify-");
    expect(code).not.toContain("observability");
    expect(code).not.toContain("createShelfLogger");
    expect(code).not.toContain("const logger");
    expect(code).not.toContain("@storyshelf/auth");
    expect(code).not.toContain("design-figma");
    expect(code).toContain("testing: { runner: captureRunner },");
  });

  it("always declares dataDir: it is the capture scratch directory", () => {
    const code = server({ database: "postgres", storage: "s3" });
    expect(code).toContain('const dataDir = (file["dataDir"] as string | undefined) ?? "./data";');
    expect(code).toContain("async (_env, file) => {");
    expect(code).toContain("scratchDir: dataDir,");
  });

  it("wires the bootstrap admin token from SHELF_ADMIN_TOKEN, with or without auth", () => {
    for (const auth of ["none", "password"] as const) {
      expect(server({ auth })).toContain("adminToken: process.env.SHELF_ADMIN_TOKEN || undefined,");
    }
  });

  it("exports a definition, never a constructed app, and leaves listening to storyshelf-server", () => {
    const code = server();
    expect(code).toContain("export default defineShelfInstance(");
    expect(code).not.toContain("createShelfApp");
    expect(code).not.toContain("lifecycle");
    expect(code).not.toContain("node-server");
    expect(code).not.toContain("SIGTERM");
    expect(code).not.toContain("process.exit");
    expect(code).not.toContain("loadEnvFile");
    expect(code.endsWith(");\n")).toBe(true);
  });

  it("runs the password admin from the afterSetup hook, which only serve runs", () => {
    const code = server({ auth: "password" });
    expect(code).toContain("afterSetup: async ({ options, file }) => {");
    expect(code).toContain("await ensurePasswordAdmin(options.database, {");
    expect(code.indexOf("return {")).toBeLessThan(code.indexOf("afterSetup"));
    expect(server({ auth: "none" })).not.toContain("afterSetup");
  });

  it("throws on a missing required variable instead of exiting", () => {
    const code = server({ auth: "password" });
    expect(code).toContain("throw new Error(`Set ${missing.join");
  });

  it("merges imports that share a module into one line", () => {
    const code = server({ auth: "oauth", notifications: true });
    expect(code.match(/from "@storyshelf\/auth"/gu)).toHaveLength(1);
    expect(code.match(/from "@storyshelf\/app"/gu)).toHaveLength(1);
  });

  it("generates no integration import: git, chat and Figma are built in", () => {
    const code = server({ git: "git", design: true, notifications: true });
    expect(code).not.toContain("notify-");
    expect(code).not.toContain("design-figma");
    expect(code).not.toContain("gitNotifiers");
    expect(code).not.toContain("createFigmaDesign");
  });

  it("swaps the built-in email notifier for SMTP, keeping the other built-ins", () => {
    const code = server({ notifications: true });
    expect(code).toContain('from "@storyshelf/core/integrations"');
    expect(code).toContain("notifiers: (builtIn) =>");
    expect(code).toContain('provider.metadata.kind === "email"');
  });

  it("wires notifications and the auth hook when enabled", () => {
    const code = server({ auth: "password", notifications: true });
    expect(code).toContain("smtpPresetFromEnv");
    expect(code).toContain("onAuthSystemEvent: createAuthSystemHook()");
  });

  it("imports no auth hook for notifications without auth", () => {
    const code = server({ notifications: true });
    expect(code).toContain("smtpPresetFromEnv");
    expect(code).not.toContain("createAuthSystemHook");
  });

  it("omits notifications when disabled", () => {
    const code = server({ auth: "password", notifications: false });
    expect(code).not.toContain("notifiers:");
    expect(code).not.toContain("smtpPresetFromEnv");
  });

  it("wires OpenTelemetry only when observability is chosen", () => {
    const code = server({ observability: true });
    expect(code).toContain("initObservabilityFromEnv");
    expect(code).toContain("logger: shelfLogger,");
  });

  it("provisions the env-driven admin for password auth", () => {
    const code = server({ auth: "password" });
    expect(code).toContain(
      'import { createShelfAuth, ensurePasswordAdmin } from "@storyshelf/auth";',
    );
    expect(code).toContain("await ensurePasswordAdmin(options.database, {");
  });

  it("emits OIDC wiring for oauth on non-AWS targets", () => {
    const code = server({ auth: "oauth", deployTarget: "local" });
    expect(code).toContain("createShelfAuth");
    expect(code).toContain("keycloakPreset");
    expect(code).toContain("SHELF_OIDC_ISSUER");
    expect(code).not.toContain("cognitoPreset");
  });

  it("puts the D1 binding stub before the database", () => {
    const code = server({ database: "d1" });
    expect(code.indexOf("function getD1Binding()")).toBeGreaterThan(-1);
    expect(code.indexOf("function getD1Binding()")).toBeLessThan(code.indexOf("const database ="));
  });

  it("stops with one line when a required variable is unset (local accounts)", () => {
    const code = server({ auth: "password" });
    expect(code).toContain('["SHELF_SECRET", "SHELF_ADMIN_PASSWORD"]');
    expect(code).toContain("Set publicBaseUrl in storyshelf.server.jsonc before starting");
    expect(code).toContain("throw new Error(`Set ${missing.join");
    expect(code.indexOf("throw new Error(`Set")).toBeLessThan(code.indexOf("return {"));
  });

  it("passes the file's publicBaseUrl and the admin token into config", () => {
    const code = server({ auth: "password" });
    expect(code).toContain('const publicBaseUrl = file["publicBaseUrl"] as string | undefined;');
    expect(code).toContain("    publicBaseUrl,");
    expect(code).toContain("baseURL: publicBaseUrl!,");
    expect(code).not.toContain("SHELF_PUBLIC_BASE_URL");
    expect(code).not.toContain("SHELF_DATA_DIR");
    expect(code).toContain("adminToken: process.env.SHELF_ADMIN_TOKEN || undefined");
    expect(code).not.toContain("process.exit(1)");
  });
});
