/**
 * The names of StoryShelf's environment variables (#1308): the `SHELF_*` type, the settings that
 * moved to the server config file, and the unprefixed names that platforms and SDKs define.
 */

/**
 * The server settings that moved to `storyshelf.server.jsonc` (ADR 0056, decision 7): each removed
 * `SHELF_*` name with the key path it moved to. The stock image refuses to boot while one is set
 * (`refuseRemovedSettings`), naming the key, and nothing turns that off: an ignored
 * security setting (`SHELF_STORYBOOK_HOSTING=sandboxed`) would otherwise fall back to its default
 * unnoticed. `storyshelf-server config migrate` turns a set of them into the file.
 *
 * Secrets, platform values, the file's location and the break-glass switches stay in the environment
 * and are not here. The registry (`@storyshelf/core/config`, `SERVER_SETTINGS`) is the source of this
 * list; a core test keeps the two identical. The Fly demo, the dev server and `create-storyshelf`
 * projects still read some of these names until their own cut-over (ADR 0056, plan steps 4–5).
 */
export const REMOVED_SETTINGS = {
  SHELF_PUBLIC_BASE_URL: "publicBaseUrl",
  SHELF_DATA_DIR: "dataDir",
  SHELF_TRUST_PROXY: "trustProxy",
  SHELF_SHUTDOWN_GRACE_SECONDS: "shutdownGraceSeconds",
  SHELF_STORYBOOK_HOSTING: "storybookHosting.mode",
  SHELF_OUTBOUND_ALLOW_HOSTS: "outbound.allowHosts",
  SHELF_OUTBOUND_ALLOW_HTTP: "outbound.allowHttp",
  SHELF_OTEL_ENABLED: "observability.enabled",
  SHELF_OTEL_METRICS_INTERVAL_MS: "observability.metricsIntervalMs",
  SHELF_DATABASE_POOL_MAX: "database.poolMax",
  SHELF_DATABASE_CA: "database.ca",
  SHELF_DATABASE_CA_FILE: "database.caFile",
  SHELF_DATABASE_IAM_HOST: "database.host",
  SHELF_DATABASE_IAM_USER: "database.user",
  SHELF_DATABASE_IAM_NAME: "database.name",
  SHELF_DATABASE_IAM_REGION: "database.region",
  SHELF_DATABASE_IAM_PORT: "database.port",
  SHELF_S3_BUCKET: "storage.bucket",
  SHELF_GCS_BUCKET: "storage.bucket",
  SHELF_AZURE_ACCOUNT: "storage.account",
  SHELF_AZURE_CONTAINER: "storage.container",
  SHELF_AUTH: "auth.mode",
  SHELF_ADMIN_EMAIL: "auth.admin.email",
  SHELF_READ_ONLY_ACCOUNTS: "auth.readOnlyAccounts",
  SHELF_OIDC_ISSUER: "auth.oidc.issuer",
  SHELF_OIDC_CLIENT_ID: "auth.oidc.clientId",
  SHELF_BRAND_NAME: "branding.name",
  SHELF_LOGO_URL: "branding.logoUrl",
  SHELF_AUTH_TITLE: "branding.signIn.title",
  SHELF_AUTH_SUBTITLE: "branding.signIn.subtitle",
  SHELF_AUTH_PASSWORD_LABEL: "branding.signIn.passwordLabel",
  SHELF_AUTH_PASSWORD_PLACEHOLDER: "branding.signIn.passwordPlaceholder",
  SHELF_AUTH_SUBMIT_LABEL: "branding.signIn.submitLabel",
  SHELF_AUTH_SSO_LABEL: "branding.signIn.ssoLabelTemplate",
  SHELF_AUTH_HELP_TEXT: "branding.signIn.helpText",
  SHELF_AUTH_FOOTER_TEXT: "branding.signIn.footerText",
  SHELF_AUTH_PUBLIC_LINK_URL: "branding.signIn.publicLink.href",
  SHELF_AUTH_PUBLIC_LINK_LABEL: "branding.signIn.publicLink.label",
  SHELF_CAPTURE: "capture.enabled",
  SHELF_CAPTURE_CONCURRENCY: "capture.concurrency",
  SHELF_NAVIGATION_TIMEOUT_MS: "capture.navigationTimeoutMs",
  SHELF_BROWSER_RECYCLE_EVERY: "capture.recycleBrowserEvery",
  SHELF_REUSE_PAGES: "capture.reusePages",
  SHELF_IMAGE_ENGINE: "imageEngine.kind",
  SHELF_DIFF_WORKERS: "imageEngine.diffWorkers",
  SHELF_REMOTE_BROWSER_PROTOCOL: "remoteBrowsers[].protocol",
  SHELF_REMOTE_BROWSER_REACH: "remoteBrowsers[].reach",
  SHELF_REMOTE_BROWSER_NAME: "remoteBrowsers[].name",
  SHELF_REMOTE_BROWSER_ENGINES: "remoteBrowsers[].engines",
  SHELF_REMOTE_BROWSER_SESSIONS: "remoteBrowsers[].sessions",
  SHELF_REMOTE_BROWSER_MAX_CONNECTIONS: "remoteBrowsers[].maxConnections",
  SHELF_PURGE_TTL_DAYS: "retention.purgeTtlDays",
  SHELF_BRANCH_TTL_DAYS: "retention.branchTtlDays",
  SHELF_INSIGHTS_TTL_DAYS: "retention.insightsTtlDays",
  SHELF_AI_USAGE_TTL_DAYS: "retention.aiUsageTtlDays",
  SHELF_EXPIRED_AUTH_TTL_DAYS: "retention.expiredAuthTtlDays",
  SHELF_MAX_UPLOAD_BYTES: "uploads.maxBytes",
  SHELF_MAX_UNZIPPED_BYTES: "uploads.maxUnzippedBytes",
  SHELF_MAX_ZIP_ENTRIES: "uploads.maxZipEntries",
  SHELF_SUPERSEDE_ON_CREATE: "builds.supersedeOnCreate",
  SHELF_CAPTURE_ASSET_CACHE_SECONDS: "capture.assetCacheSeconds",
  SHELF_DEFAULT_VIEWPORTS: "capture.viewports",
  SHELF_SERVER_TIMING: "serverTiming",
  SHELF_AI_MODEL: "ai.model",
  SHELF_AI_DAILY_TOKENS: "ai.dailyTokens",
  SHELF_AI_CALLS_PER_PROJECT_PER_HOUR: "ai.callsPerProjectPerHour",
  SHELF_SMTP_HOST: "notifications.smtp.host",
  SHELF_SMTP_PORT: "notifications.smtp.port",
  SHELF_SMTP_SECURE: "notifications.smtp.secure",
  SHELF_SMTP_USER: "notifications.smtp.user",
  SHELF_SMTP_FROM: "notifications.smtp.from",
  SHELF_SES_REGION: "notifications.ses.region",
  SHELF_SES_SMTP_USER: "notifications.ses.user",
  SHELF_SES_FROM: "notifications.ses.from",
  SHELF_VAPID_PUBLIC_KEY: "notifications.vapid.publicKey",
  SHELF_VAPID_SUBJECT: "notifications.vapid.subject",
  SHELF_INTEGRATIONS_DISABLED: "integrations.disabled",
  SHELF_FIGMA_CLIENT_ID: "design.figma.clientId",
  SHELF_GITHUB_APP_ID: "git.github.appId",
  SHELF_GITHUB_API_URL: "git.github.apiUrl",
  SHELF_GITLAB_HOST: "git.gitlab.host",
  SHELF_GITLAB_TOKEN_EXPIRES: "git.gitlab.tokenExpires",
  SHELF_GIT_CONFIG_FILE: "git.configFile",
} as const satisfies Readonly<Record<`SHELF_${string}`, string>>;

/** A `SHELF_*` name that moved to the server config file. */
export type RemovedSetting = keyof typeof REMOVED_SETTINGS;

/** Any of StoryShelf's own variable names. */
export type SettingName = `SHELF_${string}`;

/**
 * Names StoryShelf reads without the prefix because a platform, SDK or specification defines them
 * and StoryShelf reads them with that exact meaning. Each entry is an exact name, or a prefix ending
 * in `_` that covers a family. The ratchet test (`ratchet.test.ts`) refuses any other unprefixed name.
 */
export const UNPREFIXED_ALLOWED: readonly string[] = [
  // Platforms inject these
  "PORT",
  "HOST",
  "NODE_ENV",
  "NODE_OPTIONS",
  "NO_COLOR",
  "DATABASE_URL",
  // Cloudflare's D1 binding (`env.DB` in a Worker), not a process variable
  "DB",
  // Cloud SDKs
  "AWS_",
  // Fly's Tigris attachment (`fly storage create`) injects it beside AWS_ENDPOINT_URL_S3 and the AWS
  // keys; read only as the S3 bucket when SHELF_S3_BUCKET is unset (`readS3Bucket`).
  "BUCKET_NAME",
  "AZURE_CLIENT_ID",
  "GOOGLE_CLOUD_PROJECT",
  // Specifications and third-party SDKs
  "OTEL_",
  "PLAYWRIGHT_SERVICE_",
  "PLAYWRIGHT_BROWSERS_PATH",
  "PUPPETEER_EXECUTABLE_PATH",
  "ANTHROPIC_API_KEY",
  "TURSO_",
  "BETTER_AUTH_SECRETS",
  "GITLAB_TOKEN",
  // Read-only platform facts
  "CI",
  "CI_",
  "GITHUB_",
  "VERCEL_",
  // CI providers the CLI reads for the commit being built (packages/cli/src/ci-env.ts; each row
  // links its documentation). GITHUB_, VERCEL_ and CI_ are covered above.
  "GITLAB_CI",
  "NETLIFY",
  "COMMIT_REF",
  "HEAD",
  "REVIEW_ID",
  "PULL_REQUEST",
  "CIRCLECI",
  "CIRCLE_",
  "BUILDKITE",
  "BUILDKITE_",
  "BITBUCKET_",
  "TF_BUILD",
  "BUILD_SOURCEVERSION",
  "BUILD_SOURCEBRANCH",
  "SYSTEM_PULLREQUEST_",
  "JENKINS_URL",
  "GIT_COMMIT",
  "GIT_LOCAL_BRANCH",
  "BRANCH_NAME",
  "CHANGE_ID",
  "FLY_APP_NAME",
  "CONTAINER_APP_",
  "DEPLOY_PRIME_URL",
  "DIGITALOCEAN_APP_ID",
  "HEROKU_APP_DEFAULT_DOMAIN_NAME",
  "RAILWAY_PUBLIC_DOMAIN",
  "RENDER_EXTERNAL_",
  "WEBSITE_HOSTNAME",
];
