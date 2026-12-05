/**
 * The pluggable parts' fixed kinds (ADR 0056, decision 5). A config file names a `kind`; the code maps
 * it to a lazy `import()` of one of our own subpaths and the optional peers that subpath needs. The
 * file can never name a module. Each peer here is checked against `config/version-manifest.json`.
 */
import type { SettingKind } from "./types.ts";

/** Each pluggable part, keyed by its config key, with its closed list of kinds. */
export const SETTING_KINDS = {
  database: [
    {
      kind: "sqlite",
      module: "@storyshelf/db/sqlite",
      peers: [],
      description: "SQLite (`node:sqlite`) on the data directory.",
    },
    {
      kind: "postgres",
      module: "@storyshelf/db/postgres",
      peers: ["postgres"],
      description: "Postgres at `DATABASE_URL` (postgres.js).",
    },
    {
      kind: "mysql",
      module: "@storyshelf/db/mysql",
      peers: ["mysql2"],
      description: "MySQL at `DATABASE_URL` (mysql2).",
    },
    {
      kind: "postgres-rds-iam",
      module: "@storyshelf/db/postgres/rds-iam",
      peers: ["postgres", "@aws-sdk/rds-signer"],
      description: "RDS or Aurora Postgres with short-lived IAM tokens.",
    },
  ],
  storage: [
    {
      kind: "local",
      module: "@storyshelf/core/storage/local",
      peers: [],
      description: "Files on the data directory.",
    },
    {
      kind: "s3",
      module: "@storyshelf/storage/s3",
      peers: ["@aws-sdk/client-s3", "@aws-sdk/lib-storage"],
      description: "S3 or an S3-compatible store.",
    },
    {
      kind: "gcs",
      module: "@storyshelf/storage/gcs",
      peers: ["@google-cloud/storage"],
      description: "Google Cloud Storage.",
    },
    {
      kind: "azure",
      module: "@storyshelf/storage/azure",
      peers: ["@azure/identity", "@azure/storage-blob"],
      description: "Azure Blob Storage.",
    },
  ],
  remoteBrowsers: [
    {
      kind: "remote",
      module: "@storyshelf/runner/remote",
      peers: [],
      description: "One generic remote browser over Playwright or CDP (`remoteBrowser`).",
    },
    {
      kind: "azure-playwright",
      module: "@storyshelf/runner/remote",
      peers: [],
      description: "An Azure Playwright Workspace (`PLAYWRIGHT_SERVICE_URL` and its token).",
    },
  ],
  imageEngine: [
    {
      kind: "pngjs",
      module: "@storyshelf/runner/images",
      peers: [],
      description: "Pure JavaScript PNG codec; runs anywhere.",
    },
    {
      kind: "sharp",
      module: "@storyshelf/runner/images",
      peers: ["sharp"],
      description: "libvips through sharp; faster on large screenshots.",
    },
  ],
  notifiers: [
    {
      kind: "smtp",
      module: "@storyshelf/core/integrations",
      peers: ["nodemailer"],
      description: "Email through an SMTP server.",
    },
    {
      kind: "ses",
      module: "@storyshelf/core/integrations",
      peers: ["nodemailer"],
      description: "Email through Amazon SES's SMTP interface.",
    },
  ],
} as const satisfies Readonly<Record<string, readonly SettingKind[]>>;

/** A pluggable part's config key. */
export type PluggablePart = keyof typeof SETTING_KINDS;
