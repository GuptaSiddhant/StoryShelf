// Must load first: tsyringe (via @peculiar/x509 in passkey auth) throws at import without it, and the
// bundler does not preserve the transitive side-effect import.
import "reflect-metadata";
import {
  createAuthSystemHook,
  defineShelfInstance,
  type ShelfInstanceContext,
} from "@storyshelf/app";
import { createShelfAuth, ensurePasswordAdmin } from "@storyshelf/auth";
import { parseReadOnlyAccounts } from "@storyshelf/core/auth";
import type { ServerConfigFile, ShelfConfig, ShelfOptions } from "@storyshelf/core/config";
import { readSetting, refuseRemovedSettings } from "@storyshelf/core/config";
import {
  createEmailNotifier,
  gitFromEnv,
  integrationsFromEnv,
  smtpPresetFromEnv,
} from "@storyshelf/core/integrations";
import { createShelfLogger } from "@storyshelf/core/logger";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { otelLogMixin } from "@storyshelf/observability";
import { initObservabilityFromEnv } from "@storyshelf/observability/node";
import { createCaptureRunner } from "@storyshelf/runner";
/**
 * Fly demo instance (the module `storyshelf-server serve` loads, `package.json#storyshelf.server`) — SQLite on the volume, objects on the volume or in S3-compatible storage.
 *
 * Bundled by rolldown from workspace sources (`rolldown.config.ts`), so it
 * deploys whatever is on `main` with no publish step. `nub run dev` runs this
 * file from source instead.
 *
 * Every non-secret setting comes from `storyshelf.server.jsonc` (ADR 0056, #1088), which `fly.toml`
 * puts at `/app/config/storyshelf.server.jsonc` and the bin validates before it calls this factory.
 * The environment keeps the secrets (`SHELF_SECRET`, `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`,
 * `SHELF_DEMO_VIEWER_PASSWORD`, `ANTHROPIC_API_KEY`, `FLY_SPRITES_TOKEN`, `SPRITE_BROWSER_SECRET`),
 * the platform's values (`PORT`, `FLY_APP_NAME`, `BUCKET_NAME`, `AWS_*`, `OTEL_*`) and the
 * break-glass switches. A setting that moved to the file refuses boot (`refuseRemovedSettings`), as
 * in the official image.
 *
 *  - @storyshelf/db/sqlite → {dataDir}/shelf.db (`dataDir`, default /data)
 *  - @storyshelf/core/storage/local → dataDir, or @storyshelf/storage/s3 (Tigris) with `storage.bucket` or `BUCKET_NAME`
 *  - @storyshelf/runner → chrome-headless-shell installed in the image
 *
 * Capture stays in-process: the 1-CPU Fly VM is below the threshold where
 * core would fork a capture child, so a `testing.workerEntry` would never apply.
 */
import { mkdirSync } from "node:fs";
import { aiFrom, aiLogFields } from "./ai.ts";
import { databaseDeps } from "./demo-viewer-db.ts";
import { ensureDemoViewer } from "./demo-viewer.ts";
import {
  adminEmailOf,
  aiSettingsFrom,
  coreEnv,
  dataDirOf,
  demoFile,
  imageOptionsFrom,
  operatorConfigFrom,
  runnerOptionsFrom,
  trustProxyFrom,
  uiFrom,
  refuseAdminAsReadOnly,
  refusePlaceholders,
  type DemoFile,
} from "./file-settings.ts";
import { refuseLegacyVariables } from "./legacy-env.ts";
import { requireAuthOnFly } from "./require-auth.ts";
import { browsersFor, spriteFromEnv } from "./sprite.ts";
import { storageFrom } from "./storage.ts";

type Env = Readonly<Record<string, string | undefined>>;
type Logger = ReturnType<typeof createShelfLogger>;
type EmailSender = Awaited<ReturnType<typeof smtpPresetFromEnv>>;

// The demo's one read-only account (#1275). The password is the Fly secret; it is never logged.
// Retried each minute because `storyshelf-ui` is created by the first upload, which can come
// after this boot; every run is idempotent and cheap.
async function provisionDemoViewer(options: ShelfOptions, env: Env, logger: Logger): Promise<void> {
  try {
    const done = await ensureDemoViewer(
      databaseDeps(options.database),
      env["SHELF_DEMO_VIEWER_PASSWORD"],
    );
    if (done.userCreated || done.memberAdded || done.credentialSet || done.roleFixed)
      logger.info(done, "Demo viewer provisioned");
  } catch (error) {
    logger.error({ err: error }, "Demo viewer provisioning failed");
  }
}

/** Boot hooks, once the database is migrated and before the port opens: the admin, then the demo viewer. */
async function bootHooks({ options, env, file }: ShelfInstanceContext): Promise<void> {
  const logger = options.logger ?? createShelfLogger({ mixin: otelLogMixin });
  const authPassword = readSetting(env, "SHELF_ADMIN_PASSWORD");
  if (!authPassword) return;
  const authEmail = adminEmailOf(demoFile(file));
  await ensurePasswordAdmin(options.database, { email: authEmail, password: authPassword });
  logger.info({ email: authEmail }, "Local admin login enabled from SHELF_ADMIN_PASSWORD");
  if (env["SHELF_DEMO_VIEWER_PASSWORD"]) {
    await provisionDemoViewer(options, env, logger);
    setInterval(() => {
      provisionDemoViewer(options, env, logger).catch(() => {}); // Intentionally empty — it logs its own errors
    }, 60_000).unref();
  }
}

/** What the boot log says about the parts: never a bucket, a key, a token or a URL. */
function logParts(
  logger: Logger,
  storageLog: ReturnType<typeof storageFrom>["log"],
  spriteBrowser: boolean,
  ai: ShelfOptions["ai"],
): void {
  // Which storage serves the objects: the origin of the endpoint only, never the bucket or a key.
  logger.info(storageLog, "object storage");
  // Only whether the Sprite is configured: its token, secret and URL never reach a log.
  logger.info({ spriteBrowser }, "remote browsers");
  // Only the model in use (null while AI is off): the Anthropic key never reaches a log.
  logger.info(aiLogFields(ai), "ai insights");
}

/** The volume's database, the object store, the capture runner and AI, each logged without secrets. */
function openParts(
  raw: ServerConfigFile,
  env: Env,
  logger: Logger,
): Pick<ShelfOptions, "database" | "storage" | "testing" | "ai"> {
  const file = demoFile(raw);
  const dataDir = dataDirOf(file);
  mkdirSync(dataDir, { recursive: true });
  const database = createSqliteDatabase(`${dataDir}/shelf.db`);
  const { storage, log: storageLog } = storageFrom(file, env, dataDir);
  // With FLY_SPRITES_TOKEN and SPRITE_BROWSER_SECRET set, `chromium@sprite` (a hibernating Fly Sprite,
  // apps/fly-app/sprite/) is selectable beside the VM's own Chromium; unset, only the latter.
  const sprite = spriteFromEnv(env);
  // AI insights (ADR 0016) only with ANTHROPIC_API_KEY set: text only, the file's `ai.*` keys.
  // Unset, no `ai` is passed and the app answers `501 ai-disabled` with no AI UI, as before.
  const ai = aiFrom(env, aiSettingsFrom(raw));
  logParts(logger, storageLog, sprite !== null, ai);
  const runner = createCaptureRunner({ browsers: browsersFor(sprite), ...runnerOptionsFrom(file) });
  return { database, storage, testing: { runner, ...imageOptionsFrom(file) }, ai };
}

interface AuthParts {
  file: DemoFile;
  env: Env;
  database: ShelfOptions["database"];
  emailSender: EmailSender;
  fromEmail: string | undefined;
  baseURL: string;
  logger: Logger;
}

/** SHELF_ADMIN_PASSWORD without a valid SHELF_SECRET refuses to start (createShelfAuth throws). On Fly, `requireAuthOnFly` already refused a missing password (#1360). */
function authOf(parts: AuthParts): ShelfOptions["auth"] {
  const { file, env } = parts;
  if (!readSetting(env, "SHELF_ADMIN_PASSWORD")) return undefined;
  return createShelfAuth({
    db: parts.database,
    secret: readSetting(env, "SHELF_SECRET") ?? "",
    baseURL: parts.baseURL,
    passkeys: {},
    emailSender: parts.emailSender,
    fromEmail: parts.fromEmail,
    onAuthSystemEvent: createAuthSystemHook(),
    logger: parts.logger,
    // Shared accounts that sign in and read but never write (#1274).
    readOnlyAccounts: parseReadOnlyAccounts(file.auth?.readOnlyAccounts?.join(",")),
  }).adapter;
}

/** The `ShelfConfig`: the secrets from the environment, the rest from the file. */
function configOf(raw: ServerConfigFile, env: Env): ShelfConfig {
  const file = demoFile(raw);
  const trustProxy = trustProxyFrom(file, env);
  const previousSecret = readSetting(env, "SHELF_SECRET_PREVIOUS");
  return {
    // Retention, uploads, `serverTiming`, the outbound allow-list, … as the file sets them.
    ...operatorConfigFrom(raw),
    secret: readSetting(env, "SHELF_SECRET"),
    // Rotation: keep the old SHELF_SECRET here until stored credentials are re-encrypted.
    previousSecret: previousSecret === "" ? undefined : previousSecret,
    migrateCredentialsOnBoot: readSetting(env, "SHELF_SECRET_MIGRATE") === "true",
    adminToken: readSetting(env, "SHELF_ADMIN_TOKEN"),
    publicBaseUrl: file.publicBaseUrl,
    ...(trustProxy === undefined ? {} : { trustProxy }),
    scratchDir: dataDirOf(file),
  };
}

/**
 * Every built-in integration is registered (ADR 0049) and idle until a project configures it. With
 * `notifications.smtp` set, the built-in `email` notifier is swapped for one that sends through that
 * transport (undefined keeps invites out-of-band).
 */
function notificationsOf(
  integrations: ReturnType<typeof integrationsFromEnv>,
  emailSender: EmailSender,
  fromEmail: string | undefined,
): ShelfOptions["notifications"] {
  return {
    notifiers: (builtIn) =>
      integrations.notifiers(
        emailSender
          ? builtIn.map((provider) =>
              provider.metadata.kind === "email"
                ? createEmailNotifier(emailSender, { from: fromEmail })
                : provider,
            )
          : builtIn,
      ),
    ...(fromEmail ? { config: { fromEmail } } : {}),
  };
}

/** Git connections (ADR 0054, decision 9) from the file's `git.*` keys and the secrets. */
function openGit(readerEnv: Env, logger: Logger): ReturnType<typeof gitFromEnv> {
  const git = gitFromEnv(readerEnv);
  logger.info({ gitConnections: (git.connections ?? []).map((c) => c.id) }, "git connections");
  return git;
}

/** The environment and the file are both checked before anything opens: a bad one stops boot first. */
function refuseBadSettings(env: Env, raw: ServerConfigFile): void {
  // A setting that moved to the file never falls back to its default (ADR 0056, decision 7).
  refuseRemovedSettings(env);
  refuseLegacyVariables(env);
  requireAuthOnFly(env);
  refusePlaceholders(raw);
  refuseAdminAsReadOnly(demoFile(raw));
}

/** Email, git, design and notifications, from the file's keys (as core's readers take them) and the secrets. */
async function integrationParts(
  readerEnv: Env,
  logger: Logger,
): Promise<
  Pick<ShelfOptions, "git" | "design" | "notifications"> & {
    emailSender: EmailSender;
    fromEmail: string | undefined;
  }
> {
  const emailSender = await smtpPresetFromEnv({ ...readerEnv }, logger);
  const fromEmail = readSetting(readerEnv, "SHELF_SMTP_FROM");
  // `integrations.disabled` turns integrations off without code (#1126); an unknown kind stops startup.
  const integrations = integrationsFromEnv(readerEnv);
  return {
    emailSender,
    fromEmail,
    git: openGit(readerEnv, logger),
    design: integrations.design,
    notifications: notificationsOf(integrations, emailSender, fromEmail),
  };
}

/** The demo's options: the config file the bin validated, and the secrets from `env`. */
async function demoOptions(env: Env, raw: ServerConfigFile): Promise<ShelfOptions> {
  refuseBadSettings(env, raw);
  const file = demoFile(raw);
  const readerEnv = coreEnv(raw, env);
  const config = configOf(raw, env);
  // Observability first (noop unless OTEL_EXPORTER_OTLP_ENDPOINT is set).
  const observability = await initObservabilityFromEnv({ ...readerEnv });
  const logger = createShelfLogger({ mixin: otelLogMixin });
  const parts = openParts(raw, env, logger);
  const { emailSender, fromEmail, ...integrations } = await integrationParts(readerEnv, logger);
  const baseURL = config.publicBaseUrl ?? `http://localhost:${Number(env["PORT"] ?? 3000)}`;
  return {
    ...parts,
    ...integrations,
    auth: authOf({ file, env, database: parts.database, emailSender, fromEmail, baseURL, logger }),
    ui: uiFrom(file),
    logger,
    observability,
    config,
  };
}

export default defineShelfInstance(demoOptions, { afterSetup: bootHooks });
