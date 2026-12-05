import { describe, expect, it } from "vitest";
import { REMOVED_SETTINGS } from "../env-settings/index.ts";
import { loadServerConfig } from "./loader.ts";
import { migrateEnvironment } from "./migrate.ts";
import { FILE_SETTINGS } from "./registry.ts";

const SECRET = "s".repeat(40);

/** An environment that sets most moved variables, as an image deployment did before the file. */
const OLD_ENV = {
  SHELF_PUBLIC_BASE_URL: "https://shelf.example.com",
  SHELF_DATA_DIR: "/srv/shelf",
  SHELF_TRUST_PROXY: "2",
  SHELF_STORYBOOK_HOSTING: "sandboxed",
  SHELF_OUTBOUND_ALLOW_HOSTS: "gitlab.internal, ci.internal:8443",
  SHELF_OUTBOUND_ALLOW_HTTP: "true",
  SHELF_DATABASE_POOL_MAX: "12",
  SHELF_S3_BUCKET: "acme-shelf",
  SHELF_AUTH: "password",
  SHELF_ADMIN_EMAIL: "ops@example.com",
  SHELF_READ_ONLY_ACCOUNTS: "demo@example.com,viewer@example.com",
  SHELF_BRAND_NAME: "Acme",
  SHELF_AUTH_HELP_TEXT: "Ask IT",
  SHELF_CAPTURE: "off",
  SHELF_CAPTURE_CONCURRENCY: "3",
  SHELF_REUSE_PAGES: "0",
  SHELF_IMAGE_ENGINE: "sharp",
  SHELF_PURGE_TTL_DAYS: "30",
  SHELF_BRANCH_TTL_DAYS: "off",
  SHELF_MAX_UPLOAD_BYTES: "500MB",
  SHELF_DEFAULT_VIEWPORTS: "desktop:1280x800,mobile:375x667",
  SHELF_SERVER_TIMING: "true",
  SHELF_AI_MODEL: "claude-haiku-5-5",
  SHELF_SMTP_HOST: "smtp.example.com",
  SHELF_SMTP_PORT: "465",
  SHELF_SMTP_SECURE: "1",
  SHELF_SMTP_FROM: "shelf@example.com",
  SHELF_INTEGRATIONS_DISABLED: "teams,figma",
  SHELF_GITHUB_APP_ID: "123456",
  SHELF_GITLAB_TOKEN_EXPIRES: "2027-06-30",
  // Secrets and platform values stay in the environment.
  SHELF_SECRET: SECRET,
  SHELF_ADMIN_PASSWORD: "a password",
  SHELF_SMTP_PASS: "smtp pass",
  SHELF_GITHUB_APP_PRIVATE_KEY_FILE: "/run/secrets/github.pem",
  DATABASE_URL: "postgres://user:pw@db/shelf",
  PORT: "3000",
};

describe("migrateEnvironment (config migrate)", () => {
  it("turns the moved variables into the file, with each value's meaning kept", () => {
    const { file, problems } = migrateEnvironment(OLD_ENV);
    expect(problems).toEqual([]);
    expect(file).toMatchObject({
      publicBaseUrl: "https://shelf.example.com",
      dataDir: "/srv/shelf",
      trustProxy: 2,
      storybookHosting: { mode: "sandboxed" },
      outbound: { allowHosts: ["gitlab.internal", "ci.internal:8443"], allowHttp: true },
      database: { poolMax: 12 },
      storage: { kind: "s3", bucket: "acme-shelf" },
      auth: {
        mode: "password",
        admin: { email: "ops@example.com" },
        readOnlyAccounts: ["demo@example.com", "viewer@example.com"],
      },
      branding: { name: "Acme", signIn: { helpText: "Ask IT" } },
      capture: {
        enabled: false,
        concurrency: 3,
        reusePages: false,
        viewports: [
          { name: "desktop", width: 1280, height: 800 },
          { name: "mobile", width: 375, height: 667 },
        ],
      },
      imageEngine: { kind: "sharp" },
      retention: { purgeTtlDays: 30, branchTtlDays: null },
      uploads: { maxBytes: 500_000_000 },
      serverTiming: true,
      ai: { model: "claude-haiku-5-5" },
      notifications: {
        smtp: { host: "smtp.example.com", port: 465, secure: true, from: "shelf@example.com" },
      },
      integrations: { disabled: ["teams", "figma"] },
      git: { github: { appId: "123456" }, gitlab: { tokenExpires: "2027-06-30" } },
    });
  });

  it("names the secrets that stay, and never puts a secret or platform value in the file", () => {
    const migration = migrateEnvironment(OLD_ENV);
    expect(migration.secrets).toEqual([
      "SHELF_SECRET",
      "SHELF_ADMIN_PASSWORD",
      "SHELF_SMTP_PASS",
      "SHELF_GITHUB_APP_PRIVATE_KEY",
    ]);
    const text = JSON.stringify(migration);
    for (const value of [SECRET, "a password", "smtp pass", "pw@db", "/run/secrets"]) {
      expect(text).not.toContain(value);
    }
  });

  it("lists every moved variable it read, so they can be unset", () => {
    const { moved } = migrateEnvironment(OLD_ENV);
    const expected = Object.keys(OLD_ENV).filter((name) => name in REMOVED_SETTINGS);
    expect(new Set(moved)).toEqual(new Set(expected));
    expect(moved).toHaveLength(expected.length);
  });

  it("round-trips: the printed file loads, and the environment without the moved names boots it", async () => {
    const { file, moved } = migrateEnvironment(OLD_ENV);
    const rest = Object.fromEntries(
      Object.entries(OLD_ENV).filter(([name]) => !moved.includes(name)),
    );
    const loaded = await loadServerConfig(
      { ...rest, SHELF_SERVER_CONFIG_JSON: JSON.stringify(file, null, 2) },
      { projectDir: "/nonexistent", imagePath: "/nonexistent/x.jsonc" },
    );
    expect(loaded.origin).toBe("env-json");
    expect(loaded.file).toEqual(file);
  });

  it("infers the kinds: GCS, Azure, RDS IAM and the one remote browser", () => {
    expect(migrateEnvironment({ SHELF_GCS_BUCKET: "b" }).file).toEqual({
      storage: { kind: "gcs", bucket: "b" },
    });
    expect(
      migrateEnvironment({ SHELF_AZURE_CONTAINER: "c", SHELF_AZURE_CONNECTION_STRING: "x" }).file,
    ).toEqual({ storage: { kind: "azure", container: "c" } });
    expect(
      migrateEnvironment({ SHELF_DATABASE_IAM_HOST: "h", SHELF_DATABASE_IAM_PORT: "5433" }).file,
    ).toEqual({ database: { host: "h", port: 5433, kind: "postgres-rds-iam" } });
    const remote = migrateEnvironment({
      SHELF_REMOTE_BROWSER_ENDPOINT: "wss://user:key@grid.example.com/",
      SHELF_REMOTE_BROWSER_PROTOCOL: "playwright",
      SHELF_REMOTE_BROWSER_REACH: "loopback",
      SHELF_REMOTE_BROWSER_ENGINES: "chromium, firefox",
    });
    expect(remote.file).toEqual({
      remoteBrowsers: [
        {
          kind: "remote",
          protocol: "playwright",
          reach: "loopback",
          engines: ["chromium", "firefox"],
        },
      ],
    });
    expect(remote.secrets).toEqual(["SHELF_REMOTE_BROWSER_ENDPOINT"]);
    expect(JSON.stringify(remote)).not.toContain("key@grid");
  });

  it("keeps trust proxy off as false, which also opts out on Fly", () => {
    expect(migrateEnvironment({ SHELF_TRUST_PROXY: "false" }).file).toEqual({ trustProxy: false });
    expect(migrateEnvironment({ SHELF_TRUST_PROXY: "10.0.0.0/8" }).file).toEqual({
      trustProxy: ["10.0.0.0/8"],
    });
  });

  it("reports a value no key accepts by its name, never the value, and leaves it out", () => {
    const migration = migrateEnvironment({
      SHELF_CAPTURE_CONCURRENCY: "lots-of-them",
      SHELF_LOGO_URL: "https://user:hunter2@cdn.example.com/logo.svg",
      SHELF_S3_BUCKET: "a",
      SHELF_GCS_BUCKET: "b",
    });
    expect(migration.problems).toEqual([
      "SHELF_LOGO_URL: its value is not valid for branding.logoUrl; set the key by hand",
      "SHELF_CAPTURE_CONCURRENCY: its value is not valid for capture.concurrency; set the key by hand",
      "more than one storage backend is set; keep one storage.kind",
    ]);
    expect(JSON.stringify(migration)).not.toMatch(/lots-of-them|hunter2/u);
  });

  it("is empty for an environment with nothing to move", () => {
    expect(migrateEnvironment({ SHELF_SECRET: SECRET, PORT: "1" })).toEqual({
      file: {},
      secrets: ["SHELF_SECRET"],
      moved: [],
      problems: [],
    });
  });
});

describe("REMOVED_SETTINGS (@storyshelf/common)", () => {
  it("is exactly the registry's non-secret environment names, each with its key path", () => {
    const fromRegistry = Object.fromEntries(
      FILE_SETTINGS.flatMap((setting) => setting.env.map((name) => [name, setting.key])),
    );
    expect(REMOVED_SETTINGS).toEqual(fromRegistry);
  });
});
