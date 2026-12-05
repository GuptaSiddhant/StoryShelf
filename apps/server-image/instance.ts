// Must load first: tsyringe (via @peculiar/x509 in passkey auth) throws at import without it.
import "reflect-metadata";
import {
  createAuthSystemHook,
  defineShelfInstance,
  type ShelfInstanceContext,
} from "@storyshelf/app";
import { createShelfAuth, ensurePasswordAdmin } from "@storyshelf/auth";
import { parseReadOnlyAccounts } from "@storyshelf/core/auth";
import {
  envNameOf,
  readSetting,
  refuseRemovedSettings,
  type ServerConfigFile,
  type ShelfConfig,
  type ShelfOptions,
} from "@storyshelf/core/config";
import {
  createEmailNotifier,
  createFigmaDesign,
  figmaOAuthFromEnv,
  gitFromEnv,
  integrationsFromEnv,
  sesPresetFromEnv,
  smtpPresetFromEnv,
  vapidConfigFromEnv,
} from "@storyshelf/core/integrations";
import { createShelfLogger } from "@storyshelf/core/logger";
import { otelLogMixin } from "@storyshelf/observability";
import { initObservabilityFromEnv } from "@storyshelf/observability/node";
import { createCaptureRunner } from "@storyshelf/runner";
/**
 * The StoryShelf product image's instance (`docker run ghcr.io/guptasiddhant/storyshelf`): the module
 * `storyshelf-server serve` loads (`package.json#storyshelf.server`), never a constructed app.
 *
 * Every non-secret setting comes from `storyshelf.server.jsonc` (ADR 0056), which the bin has found
 * and validated before it calls the factory: `SHELF_SERVER_CONFIG_JSON`, `SHELF_SERVER_CONFIG`, or
 * `/app/config/storyshelf.server.jsonc` (the `-hosting` variant bakes one with `capture.enabled:
 * false`). The environment keeps only the secrets (`SHELF_SECRET`, `SHELF_SECRET_PREVIOUS`,
 * `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`, `SHELF_SMTP_PASS`, `SHELF_SES_SMTP_PASS`,
 * `SHELF_VAPID_PRIVATE_KEY`, `SHELF_FIGMA_CLIENT_SECRET`, `SHELF_GITHUB_APP_PRIVATE_KEY[_FILE]`,
 * `SHELF_GITLAB_TOKEN[_FILE]`, `SHELF_REMOTE_BROWSER_ENDPOINT`, `SHELF_REMOTE_BROWSER_TOKEN`,
 * `SHELF_AZURE_CONNECTION_STRING`, `ANTHROPIC_API_KEY`), the platform's values (`PORT`,
 * `DATABASE_URL`, `BUCKET_NAME`, `AWS_*`, `AZURE_CLIENT_ID`, `GOOGLE_CLOUD_PROJECT`,
 * `PLAYWRIGHT_SERVICE_*`, `OTEL_*`, `FLY_APP_NAME`) and the break-glass switches. Every other server
 * `SHELF_*` name refuses boot, naming the key it moved to (`refuseRemovedSettings`, even with
 * `SHELF_ALLOW_OLD_NAMES=1`); `storyshelf-server config migrate` prints the file. Sign-in is on:
 * `SHELF_ADMIN_PASSWORD` and `SHELF_SECRET` are required unless `auth.mode` is `none`. Bundled by
 * rolldown (`rolldown.config.ts`).
 */
import { mkdirSync } from "node:fs";
import { aiFrom } from "./ai.ts";
import { browsersFrom } from "./browsers.ts";
import { coreEnv } from "./core-env.ts";
import { databaseFrom, unverifiedDatabaseTls } from "./database.ts";
import {
  authFrom,
  captureEnabled,
  hasCaptureBrowser,
  imageOptionsFrom,
  isLoopback,
  runnerOptionsFrom,
  storybookHostingFrom,
} from "./env.ts";
import { dataDirOf, imageFile, nonEmpty, type Env, type ImageFile } from "./file.ts";
import { aiSettingsFrom, operatorConfigFrom, trustProxyFrom, uiFrom } from "./settings.ts";
import { storageFrom } from "./storage.ts";

const hostname = "0.0.0.0";

type Logger = ReturnType<typeof createShelfLogger>;
type EmailSender = Awaited<ReturnType<typeof smtpPresetFromEnv>>;

/** The database and the object store, opened (and logged). */
function openAdapters(
  file: ImageFile,
  env: Env,
  logger: Logger,
): Pick<ShelfOptions, "database" | "storage"> {
  const dataDir = dataDirOf(file);
  mkdirSync(dataDir, { recursive: true });
  const { database, log: databaseLog } = databaseFrom(file, env, dataDir);
  const { storage, log: storageLog } = storageFrom(file, env, dataDir);
  logger.info({ ...databaseLog, ...storageLog }, "adapters");
  if (unverifiedDatabaseTls(file, env)) {
    logger.warn(
      { sslmode: "unverified" },
      "DATABASE_URL asks for TLS without checking the database certificate; set database.ca (or database.caFile) and sslmode=verify-full",
    );
  }
  return { database, storage };
}

/** Capture, when it runs: the runner with its browsers (logged by name, never an endpoint or a token). */
function testingOf(file: ImageFile, env: Env, logger: Logger): ShelfOptions["testing"] {
  if (!captureEnabled(file, hasCaptureBrowser())) return undefined;
  const browsers = browsersFrom(file, env);
  const remotes = browsers.filter((browser) => typeof browser !== "string");
  logger.info({ remoteBrowsers: remotes.map((browser) => browser.name) }, "remote browsers");
  return {
    runner: createCaptureRunner({ browsers, ...runnerOptionsFrom(file) }),
    ...imageOptionsFrom(file),
  };
}

/** AI insights (#1548): off without `ANTHROPIC_API_KEY`; the key is never logged. */
async function openAi(
  file: ServerConfigFile,
  env: Env,
  logger: Logger,
): Promise<ShelfOptions["ai"]> {
  const { ai, log } = await aiFrom(env, aiSettingsFrom(file));
  logger.info(log, "ai insights");
  return ai;
}

/** Git connections (ADR 0054, decision 9): the key and token are never logged. */
function openGit(readerEnv: Env, logger: Logger): ReturnType<typeof gitFromEnv> {
  // A half-set connection stops the server here, naming the variable or key and never its value.
  const git = gitFromEnv(readerEnv);
  logger.info(
    {
      gitConnections: (git.connections ?? []).map((connection) => connection.id),
      gitLinks: git.links?.length ?? 0,
    },
    "git connections",
  );
  return git;
}

/** Email through SMTP (`notifications.smtp`), else Amazon SES (`notifications.ses`), else none. */
async function openEmail(readerEnv: Env, logger: Logger): Promise<EmailSender> {
  return (
    (await smtpPresetFromEnv({ ...readerEnv }, logger)) ??
    (await sesPresetFromEnv({ ...readerEnv }, logger))
  );
}

interface AuthParts {
  file: ImageFile;
  env: Env;
  database: ShelfOptions["database"];
  emailSender: EmailSender;
  logger: Logger;
  baseURL: string;
}

/** Sign-in first: a short SHELF_SECRET throws here, before anything listens. */
function authOf({
  file,
  env,
  database,
  emailSender,
  logger,
  baseURL,
}: AuthParts): ShelfOptions["auth"] {
  const imageAuth = authFrom(file, env);
  if (imageAuth.mode !== "password") return undefined;
  return createShelfAuth({
    db: database,
    secret: imageAuth.secret,
    baseURL,
    passkeys: {},
    emailSender,
    fromEmail: file.notifications?.smtp?.from ?? file.notifications?.ses?.from,
    onAuthSystemEvent: createAuthSystemHook(),
    logger,
    // Shared accounts that sign in and read but never write (#1274).
    readOnlyAccounts: parseReadOnlyAccounts(file.auth?.readOnlyAccounts?.join(",")),
    // Subdomain hosting (ADR 0051, decision 9) needs the __Host- prefixed session cookie.
    hostSessionCookie: file.storybookHosting?.mode === "subdomain",
  }).adapter;
}

/** The `ShelfConfig`: the secrets from the environment, the rest from the file. */
function configOf(raw: ServerConfigFile, env: Env): ShelfConfig {
  const file = imageFile(raw);
  const storybookHosting = storybookHostingFrom(file);
  const trustProxy = trustProxyFrom(file, env);
  return {
    ...operatorConfigFrom(raw),
    secret: nonEmpty(readSetting(env, envNameOf("secret"))),
    // Rotation (guides/deployment/secret-rotation): the old key decrypts until credentials move.
    previousSecret: nonEmpty(readSetting(env, envNameOf("previousSecret"))),
    migrateCredentialsOnBoot: readSetting(env, "SHELF_SECRET_MIGRATE") === "true",
    adminToken: readSetting(env, envNameOf("adminToken")),
    publicBaseUrl: file.publicBaseUrl,
    ...(storybookHosting === undefined ? {} : { storybookHosting }),
    ...(trustProxy === undefined ? {} : { trustProxy }),
    scratchDir: dataDirOf(file),
  };
}

/** Notifications: email through the configured transport, web push (ADR 0048) with the VAPID keys. */
function notificationsOf(
  file: ImageFile,
  readerEnv: Env,
  integrations: ReturnType<typeof integrationsFromEnv>,
  emailSender: EmailSender,
): ShelfOptions["notifications"] {
  // Web push: off without both keys; the subject (notifications.vapid.subject) is then required.
  const vapid = vapidConfigFromEnv(readerEnv);
  const from = file.notifications?.smtp?.from ?? file.notifications?.ses?.from;
  return {
    ...(vapid ? { vapid } : {}),
    notifiers: (builtIn) =>
      integrations.notifiers(
        emailSender
          ? builtIn.map((provider) =>
              provider.metadata.kind === "email"
                ? createEmailNotifier(emailSender, { from })
                : provider,
            )
          : builtIn,
      ),
  };
}

/** Figma with the OAuth app the file names (`design.figma.clientId`, secret in the environment). */
function designOf(
  readerEnv: Env,
  integrations: ReturnType<typeof integrationsFromEnv>,
): ShelfOptions["design"] {
  const oauth = figmaOAuthFromEnv({ ...readerEnv });
  return (builtIn) =>
    integrations.design(
      builtIn.map((provider) =>
        provider.metadata.kind === "figma" ? createFigmaDesign({ oauth }) : provider,
      ),
    );
}

/** The integrations core reads by name (email, push, Figma, git), from the file and the secrets. */
async function integrationOptions(
  file: ImageFile,
  readerEnv: Env,
  logger: Logger,
): Promise<Pick<ShelfOptions, "design" | "git" | "notifications"> & { emailSender: EmailSender }> {
  // Every built-in integration is registered (ADR 0049); integrations.disabled turns some off (#1126).
  const emailSender = await openEmail(readerEnv, logger);
  const integrations = integrationsFromEnv(readerEnv);
  return {
    emailSender,
    design: designOf(readerEnv, integrations),
    git: openGit(readerEnv, logger),
    notifications: notificationsOf(file, readerEnv, integrations, emailSender),
  };
}

/** OpenTelemetry (`observability.*` and the `OTEL_*` variables) and the logger that joins it. */
async function startTelemetry(
  readerEnv: Env,
): Promise<{ observability: ShelfOptions["observability"]; logger: Logger }> {
  const observability = await initObservabilityFromEnv({ ...readerEnv });
  return { observability, logger: createShelfLogger({ mixin: otelLogMixin }) };
}

/** The image's options, from the validated config file and the environment's secrets. */
async function imageOptions(env: Env, raw: ServerConfigFile): Promise<ShelfOptions> {
  // Before anything else: a moved setting never falls back to its default (ADR 0056, decision 7).
  refuseRemovedSettings(env);
  const file = imageFile(raw);
  const readerEnv = coreEnv(raw, env);
  const config = configOf(raw, env);
  const { observability, logger } = await startTelemetry(readerEnv);
  const adapters = openAdapters(file, env, logger);
  const { emailSender, ...integrations } = await integrationOptions(file, readerEnv, logger);
  const auth = authOf({
    file,
    env,
    database: adapters.database,
    emailSender,
    logger,
    baseURL: config.publicBaseUrl ?? `http://localhost:${Number(env["PORT"] ?? 3000)}`,
  });
  const testing = testingOf(file, env, logger);
  return {
    ...adapters,
    ...integrations,
    ui: uiFrom(file),
    logger,
    observability,
    config,
    ...(testing === undefined ? {} : { testing }),
    ...(auth ? { auth } : {}),
    ai: await openAi(raw, env, logger),
  };
}

/** The migrated database exists: ensure the password admin, or warn about an open server. */
async function ensureAdmin({ options, env, file }: ShelfInstanceContext): Promise<void> {
  const imageAuth = authFrom(imageFile(file), env);
  const logger = options.logger ?? createShelfLogger({ mixin: otelLogMixin });
  if (imageAuth.mode === "password") {
    await ensurePasswordAdmin(options.database, {
      email: imageAuth.email,
      password: imageAuth.password,
    });
    logger.info({ email: imageAuth.email }, "Local admin login enabled from SHELF_ADMIN_PASSWORD");
  } else if (!isLoopback(hostname)) {
    logger.warn({ hostname }, "auth.mode is none on a non-loopback address: every route is open");
  }
}

export default defineShelfInstance(imageOptions, { afterSetup: ensureAdmin });
