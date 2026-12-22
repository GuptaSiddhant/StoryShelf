import { parseOutboundHost } from "@storyshelf/common/http";
import type { Logger } from "pino";
import { z } from "zod";
import type { CaptureRunner } from "./adapters/capture-runner.ts";
import type { DatabaseAdapter } from "./adapters/database.ts";
import type { DesignProvider } from "./adapters/design.ts";
import type { EmailSender } from "./adapters/email-sender.ts";
import type { AdapterCategory } from "./adapters/metadata.ts";
import type { NotifierProvider } from "./adapters/notifier/provider.ts";
import type { StorageAdapter } from "./adapters/storage.ts";
import type { Ai } from "./ai.ts";
import type { Auth } from "./auth.ts";
import {
  optionAt,
  parsedOperatorSettings,
  setOption,
  type OperatorSection,
  type OperatorSetting,
} from "./config-env.ts";
import { readSetting, type SettingsEnv } from "./env-settings/index.ts";
import type { IntegrationStatus } from "./integrations/availability.ts";
import type { ShelfGitOptions } from "./integrations/git/connections/types.ts";
import type { VapidConfig } from "./integrations/push/types.ts";
import type { IntegrationOption } from "./integrations/resolve.ts";
import {
  storybookHostingSchema,
  validateStorybookHosting,
  type StorybookHostingConfig,
} from "./storybook-hosting.ts";

export { OPERATOR_SETTINGS, parseByteSize, parseViewports } from "./config-env.ts";
export type { OperatorSection, OperatorSetting, OperatorSettingKind } from "./config-env.ts";
export {
  displayValue,
  effectiveSettings,
  envConflicts,
  settingGroupOf,
  envNameOf,
  FILE_SETTINGS,
  fileValue,
  IMAGE_CONFIG_PATH,
  isServerConfigError,
  loadServerConfig,
  migrateEnvironment,
  parseServerConfigText,
  NON_CONFIG_NAMES,
  REGISTRY_ENV_NAMES,
  SERVER_CONFIG_FILE_NAME,
  SERVER_CONFIG_JSON_ENV,
  SERVER_CONFIG_PATH_ENV,
  SERVER_CONFIG_SCHEMA_PATH,
  SERVER_SECRETS,
  ServerConfigError,
  SERVER_SETTINGS,
  serverConfigJsonSchema,
  serverSetting,
  SETTING_KINDS,
  validateServerConfig,
} from "./server-settings/index.ts";
export type {
  ConfigEnv,
  EffectiveSetting,
  JsonSchema,
  LoadedServerConfig,
  NonConfigName,
  NonConfigReason,
  OperatorBinding,
  PluggablePart,
  ServerConfigFile,
  ServerConfigLookup,
  ServerConfigMigration,
  ServerConfigOrigin,
  ServerSetting,
  ServerSettingKey,
  SettingKind,
  SettingSource,
} from "./server-settings/index.ts";
export type { StorybookHostingConfig, StorybookHostingMode } from "./storybook-hosting.ts";
export {
  assertPortalOutsideContentHosts,
  classifyHost,
  contentHostLabel,
  contentHostSuffix,
  contentOriginOf,
  hostingModeOf,
  hostingOriginsOf,
  hostingOriginsOfConfig,
  isAliasLabel,
  isReservedLabel,
  isUlidShape,
  portalOriginOf,
  RESERVED_HOST_LABELS,
  storybookHostingOf,
} from "./content-hosts.ts";
export type { HostClass, HostingOrigins } from "./content-hosts.ts";

/** Brand color theme for the server-rendered UI. */
export interface BrandTheme {
  accent: string;
  accentContrast?: string;
  ring?: string;
  surface: { base: string; card: string; muted?: string; subtle?: string };
  text: { primary: string; secondary: string; muted?: string };
  border: string;
  borderSubtle?: string;
  status: { approved: string; new: string; rejected: string; info?: string };
  topbarBg?: string;
  radius?: string;
  radiusSm?: string;
  shadow?: string;
}

/** A secondary link on the sign-in page to something anyone may open without an account. */
export interface AuthPublicLink {
  /** An `https:` URL or a same-origin path (`/_/<slug>/`); nothing else is accepted. */
  href: string;
  /** Link text, e.g. "Browse the demo's Storybook without an account". */
  label: string;
}

/** Text overrides for the auth (login) UI. */
export interface AuthUiConfig {
  /** Page title, default "Sign in". */
  title?: string;
  /** Optional subtitle under the title. */
  subtitle?: string;
  /** Password field label, default "Password". */
  passwordLabel?: string;
  /** Password field placeholder. */
  passwordPlaceholder?: string;
  /** Submit button label, default "Sign in". */
  submitLabel?: string;
  /**
   * Template for SSO buttons, default "Sign in with {label}".
   * Must contain "{label}" which is replaced with the provider label.
   */
  ssoLabelTemplate?: string;
  /** Help text shown under the form. */
  helpText?: string;
  /**
   * A link under the form to public content (a public build's Storybook). It opens hosting only,
   * never review (ADR 0011). Nothing renders when unset.
   */
  publicLink?: AuthPublicLink;
  /** Footer text shown at the bottom of the card. */
  footerText?: string;
}

/** Branding overrides for the server-rendered UI. */
export interface UIConfig {
  name?: string;
  logo?: string;
  /**
   * @deprecated Ignored. The favicon is the product's own mark, served by the
   * app itself; set `logo` to rebrand the sidebar instead.
   */
  favicon?: string;
  lightTheme?: BrandTheme;
  darkTheme?: BrandTheme;
  auth?: AuthUiConfig;
}

/** Default cap for a single Storybook zip upload (1 GiB). */
export const DEFAULT_MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

/** A viewport in which stories are captured. */
export interface ShelfViewport {
  name: string;
  width: number;
  height: number;
}

/** Metadata snapshot of a configured adapter. */
export interface AdapterSnapshot {
  name: string;
  version: string;
  description?: string;
  kind: string;
  category: AdapterCategory;
}

/** Site-wide notification defaults (brand + sender identity for admin alerts). */
export interface NotificationsConfig {
  fromEmail?: string;
  fromName?: string;
  footerText?: string;
  slackUsername?: string;
}
/** Longest browser-private freshness a signed capture asset may be given, in seconds (1 hour). */
export const MAX_CAPTURE_ASSET_CACHE_SECONDS = 3600;

/** Default days a device may serve an offline Storybook after its last successful sync (ADR 0048). */
export const DEFAULT_MAX_OFFLINE_DAYS = 30;

/** Offline Storybooks (ADR 0048, decision 3). */
export interface OfflineConfig {
  /**
   * Days a device keeps serving a kept Storybook after its last successful sync; the sync answer
   * tells the worker. Default {@link DEFAULT_MAX_OFFLINE_DAYS}.
   */
  maxOfflineDays?: number;
}

/** The configured `offline.maxOfflineDays`, or the default. */
export function maxOfflineDaysOf(config: { offline?: OfflineConfig }): number {
  return config.offline?.maxOfflineDays ?? DEFAULT_MAX_OFFLINE_DAYS;
}

/** Signed Storybook asset serving for remote capture browsers (ADR 0007, decision 5). */
export interface CaptureAssetsConfig {
  /**
   * Opt-in browser-private freshness of capture-scoped signed assets, in whole seconds from 0 to
   * {@link MAX_CAPTURE_ASSET_CACHE_SECONDS}. 0 (default) keeps every signed answer `no-store`. A
   * positive value is a cap: the answer's `max-age` never exceeds the grant's remaining lifetime.
   */
  cacheMaxAgeSeconds?: number;
}

/** Policy for URLs a project configured (webhooks, chat, GitLab hosts). */
export interface OutboundConfig {
  /**
   * Exact hostnames, or `host:port`, that project URLs may reach even when they resolve to private
   * addresses, for example a self-hosted GitLab on a private network. No wildcards, schemes, paths
   * or CIDR ranges. A cloud metadata host is refused even when listed. `SHELF_OUTBOUND_ALLOW_HOSTS`.
   */
  allowHosts?: string[];
  /**
   * Allow plain `http` for the hosts in `allowHosts` only; every other host stays `https`.
   * `SHELF_OUTBOUND_ALLOW_HTTP`.
   */
  allowHttp?: boolean;
}

/** The operator's outbound allow-list variable: comma-separated exact hosts or `host:port`. */
export const OUTBOUND_ALLOW_HOSTS_ENV = "SHELF_OUTBOUND_ALLOW_HOSTS";
/** `true` lets the allow-listed hosts use plain `http`. */
export const OUTBOUND_ALLOW_HTTP_ENV = "SHELF_OUTBOUND_ALLOW_HTTP";

/** Characters that start a credential, query or fragment, any of which may carry a secret. */
const SECRET_BEARING = /[@?#]/u;

/** How an entry is named in a refusal: quoted, unless it may hold a secret (then its position). */
function entryLabel(entry: string, index: number): string {
  return SECRET_BEARING.test(entry) || entry.length > 100 ? `entry ${index + 1}` : `"${entry}"`;
}

function allowHostsFromEnv(env: SettingsEnv): string[] | undefined {
  const raw = readSetting(env, OUTBOUND_ALLOW_HOSTS_ENV)?.trim() ?? "";
  if (raw === "") {
    return undefined;
  }
  return raw.split(",").map((part, index) => {
    const entry = part.trim();
    const parsed = parseOutboundHost(entry);
    if (!parsed.ok) {
      throw new TypeError(
        `${OUTBOUND_ALLOW_HOSTS_ENV}: ${entryLabel(entry, index)} ${parsed.problem}`,
      );
    }
    return entry.toLowerCase();
  });
}

function allowHttpFromEnv(env: SettingsEnv): boolean | undefined {
  const raw = readSetting(env, OUTBOUND_ALLOW_HTTP_ENV)?.trim() ?? "";
  if (raw === "") {
    return undefined;
  }
  if (raw !== "true" && raw !== "false") {
    throw new TypeError(`${OUTBOUND_ALLOW_HTTP_ENV} must be true or false`);
  }
  return raw === "true";
}

/**
 * `config.outbound` from `SHELF_OUTBOUND_ALLOW_HOSTS` and `SHELF_OUTBOUND_ALLOW_HTTP`; undefined
 * when neither is set. Every entry is parsed strictly (`parseOutboundHost`).
 * @throws {TypeError} Naming the variable and the bad entry, never the whole value.
 */
export function outboundFromEnv(env: SettingsEnv): OutboundConfig | undefined {
  const allowHosts = allowHostsFromEnv(env);
  const allowHttp = allowHttpFromEnv(env);
  if (allowHosts === undefined && allowHttp === undefined) {
    return undefined;
  }
  return {
    ...(allowHosts === undefined ? {} : { allowHosts }),
    ...(allowHttp === undefined ? {} : { allowHttp }),
  };
}

/** Which outbound policy applies, and where it came from. */
export interface OutboundResolution {
  outbound: OutboundConfig | undefined;
  source: "options" | "env" | "none";
  /** The variables are set but code options won. */
  envIgnored: boolean;
}

/**
 * The outbound policy of an instance: an explicit `config.outbound` in code options wins over the
 * environment. The variables are validated either way, so a bad entry refuses boot even when unused.
 */
export function resolveOutboundConfig(
  env: SettingsEnv,
  fromOptions?: OutboundConfig,
): OutboundResolution {
  const fromEnv = outboundFromEnv(env);
  if (fromOptions !== undefined) {
    return { outbound: fromOptions, source: "options", envIgnored: fromEnv !== undefined };
  }
  return { outbound: fromEnv, source: fromEnv === undefined ? "none" : "env", envIgnored: false };
}

/** Where each operator setting's effective value came from, and which variables code options hid. */
export interface OperatorResolution {
  /** `config` with the variables' values filled in where code options left an option unset. */
  config: ShelfConfig;
  /** Settings whose value came from the environment. */
  fromEnv: string[];
  /** Settings that are set but whose option code options already hold. */
  envIgnored: string[];
}

/** The AI insights settings an instance builds its `Ai` from (`SHELF_AI_*`, #1548). */
export interface AiSettings {
  /** The Anthropic model id. */
  model?: string;
  /** Tokens AI may spend a day, across projects. */
  dailyTokens?: number;
  /** AI calls one project may make in an hour. */
  callsPerProjectPerHour?: number;
}

const aiSettingsSchema = z
  .object({
    model: z.string().min(1).optional(),
    dailyTokens: z.number().int().positive().optional(),
    callsPerProjectPerHour: z.number().int().positive().optional(),
  })
  .strict();

/** The schema of a section's options (looked up on use: `shelfConfigSchema` is declared below). */
function schemaOf(section: OperatorSection): z.ZodType {
  return section === "ai" ? aiSettingsSchema : shelfConfigSchema;
}

/** Validate one parsed value against the option's own schema, naming the setting on failure. */
function checkOperatorValue(setting: OperatorSetting, value: unknown): void {
  const candidate: Record<string, unknown> = {};
  setOption(candidate, setting.option, value);
  const result = schemaOf(setting.section ?? "config").safeParse(candidate);
  if (!result.success) {
    const issue = result.error.issues[0];
    const detail = issue?.message ?? "invalid";
    throw new TypeError(`${setting.name} is not valid for ${setting.option}: ${detail}`);
  }
}

/** The shared env-to-options step of one section: an explicit option wins, even `null`. */
function resolveSection(
  env: SettingsEnv,
  section: OperatorSection,
  fromOptions: object,
): { options: Record<string, unknown>; fromEnv: string[]; envIgnored: string[] } {
  const options: Record<string, unknown> = { ...fromOptions };
  const fromEnv: string[] = [];
  const envIgnored: string[] = [];
  for (const [setting, value] of parsedOperatorSettings(env, section)) {
    checkOperatorValue(setting, value);
    if (optionAt(fromOptions, setting.option) === undefined) {
      setOption(options, setting.option, value, true);
      fromEnv.push(setting.name);
    } else {
      envIgnored.push(setting.name);
    }
  }
  return { options, fromEnv, envIgnored };
}

/**
 * The operator limits of an instance (#1529): each `SHELF_*` setting of {@link OPERATOR_SETTINGS}
 * fills its `ShelfConfig` option unless code options already set it (an explicit option wins, even
 * `null`). A bad value refuses boot, naming the setting and never echoing the value, whether or not
 * an option hides it. Extends the {@link resolveOutboundConfig} pattern. `SHELF_SERVER_TIMING` is
 * one of them (#1548); the `SHELF_AI_*` rows belong to {@link resolveAiSettings}.
 * @throws {TypeError} Naming the setting.
 */
export function resolveOperatorConfig(
  env: SettingsEnv,
  fromOptions: ShelfConfig = {},
): OperatorResolution {
  const { options, fromEnv, envIgnored } = resolveSection(env, "config", fromOptions);
  return { config: options, fromEnv, envIgnored };
}

/** What {@link resolveAiSettings} read. */
export interface AiSettingsResolution {
  settings: AiSettings;
  fromEnv: string[];
  envIgnored: string[];
}

/**
 * The `SHELF_AI_*` settings (#1548), through the same registry and rules as
 * {@link resolveOperatorConfig}: code options win, a bad value throws naming the setting. It reads
 * no provider key; whether AI is on is the caller's check of `ANTHROPIC_API_KEY`.
 * @throws {TypeError} Naming the setting.
 */
export function resolveAiSettings(
  env: SettingsEnv,
  fromOptions: AiSettings = {},
): AiSettingsResolution {
  const { options, fromEnv, envIgnored } = resolveSection(env, "ai", fromOptions);
  return { settings: options, fromEnv, envIgnored };
}

/** The boot log's view of a policy: host names only (no ports, schemes or addresses). */
export function outboundLogFields(outbound?: OutboundConfig): {
  allowHosts: string[];
  allowHttp: boolean;
} {
  const hosts = (outbound?.allowHosts ?? []).flatMap((raw) => {
    const parsed = parseOutboundHost(raw);
    return parsed.ok ? [parsed.entry.host] : [];
  });
  return { allowHosts: [...new Set(hosts)], allowHttp: outbound?.allowHttp === true };
}

/**
 * Which reverse proxies in front of this server may name the client (`ShelfConfig.trustProxy`).
 * A number trusts that many hops counted from this server, whatever their address; a list trusts
 * peers whose address is one of these IPs or CIDRs; `"fly"` trusts Fly.io's proxy and reads its
 * `Fly-Client-IP` header. A forwarded header from a peer that is not trusted is never read.
 */
export type TrustProxy = number | string[] | "fly";

/** Shelf-level configuration (validated by {@link shelfConfigSchema}). */
export interface ShelfConfig {
  /** Policy for project-set outbound URLs; see {@link OutboundConfig}. */
  outbound?: OutboundConfig;
  secret?: string;
  /**
   * The secret `secret` replaced. Used only to decrypt stored credentials
   * (webhook, git-token, and notification secrets) written before a rotation;
   * new writes always use `secret`. Remove once credentials are re-encrypted.
   */
  previousSecret?: string;
  /**
   * Re-encrypt credentials still under `previousSecret` at boot. Default false:
   * site admins can run it from the System page instead. No effect without
   * `previousSecret`.
   */
  migrateCredentialsOnBoot?: boolean;
  /**
   * Bootstrap site-admin bearer token (`SHELF_ADMIN_TOKEN`).
   * Grants site-admin API access when no admin user exists yet; never
   * mint sessions from it. Distinct from `secret` (session signing).
   */
  adminToken?: string;
  /**
   * Base domain of published Storybook links. ADR 0051 (decision 6) retires it in favor of
   * `storybookHosting: { mode: "subdomain", baseDomain }` (#358); setting both stops boot.
   */
  publishedBaseDomain?: string;
  /**
   * Where published Storybooks are served from and how uploaded code is isolated from the app
   * (ADR 0051). Unset means `trusted`: path hosting on the app origin. A value that does not
   * validate stops boot; it never falls back to `trusted`.
   */
  storybookHosting?: StorybookHostingConfig;
  /**
   * Public base URL of this deployment (e.g. `https://shelf.example.com`).
   * Used as the issuer in the `/.well-known/openid-configuration` relying-party
   * helper document; falls back to the request origin when unset.
   */
  publicBaseUrl?: string;
  /**
   * Proxies allowed to report the client's IP, which keys rate limits (see {@link TrustProxy}).
   * Unset keeps the socket peer, so behind a load balancer every client shares the proxy's
   * buckets. Hosts map it from `SHELF_TRUST_PROXY` with {@link parseTrustProxy}.
   */
  trustProxy?: TrustProxy;
  /**
   * Working directory for capture and inline statics extraction. Defaults to
   * `<os.tmpdir()>/storyshelf`; publishing and capture extract there.
   */
  scratchDir?: string;
  /**
   * Days after which the daily sweep purges terminal builds (and idle pending ones). Unset (the
   * default) schedules no build purge, so an upgrade never starts deleting builds; a manual
   * `POST /api/v1/admin/purge` without a `ttlDays` uses this value, else 30. Needs a database with safe build
   * retention (ADR 0039).
   */
  purgeTtlDays?: number;
  /** Insight rows (all kinds) older than this many days are deleted daily; null keeps them (default 180). */
  insightsTtlDays?: number | null;
  /** AI usage rows older than this many days are deleted daily; null keeps them (default 400, covers every budget window). */
  aiUsageTtlDays?: number | null;
  /** Expired session and verification rows are deleted this many days after expiry; null keeps them (default 7). */
  expiredAuthTtlDays?: number | null;
  /** Branch baseline TTL, days; null disables branch GC (default 30). */
  branchTtlDays?: number | null;
  /** Branch GC interval, ms; daily sweep via interval clock (default 86_400_000). */
  branchGcIntervalMs?: number;
  maxUploadBytes?: number;
  /**
   * Emit `Server-Timing` response headers (total + db/storage roll-ups).
   * Opt-in, off by default — some deployments prefer no timing headers.
   */
  serverTiming?: boolean;
  /** `false` turns off the daily lookup of the latest published release (default on; #1525). */
  updateCheck?: boolean;
  /** Persist gzip and brotli copies of published Storybook files, made when publishing ends (default on; `false` turns it off). */
  publishedCompression?: boolean;
  /**
   * Act on `supersedes` when a build is created (ADR 0045, decision 3): cancel the older in-flight
   * builds the CLI names, for projects with `cancelSuperseded` on. Default off, so a rolling upgrade
   * never has a copy cancel builds that a previous copy cannot read as superseded (ADR 0053,
   * decision 5: readers first); turn it on one minor release after the readers shipped.
   */
  supersedeOnCreate?: boolean;
  /** Signed Storybook asset serving for remote capture browsers; see {@link CaptureAssetsConfig}. */
  captureAssets?: CaptureAssetsConfig;
  /** Offline Storybooks on installed devices (ADR 0048); see {@link OfflineConfig}. */
  offline?: OfflineConfig;
  /**
   * Largest zip (bytes) extracted inline in the upload request; a larger zip is published by a
   * `publish` job (or refused with 413 on a host that runs no consumer). The count is taken
   * while the upload streams, never from `Content-Length`. Default 50 MB; `0` sends every zip to
   * a `publish` job.
   */
  maxInlineUnzipSize?: number;
  /** Most entries an uploaded Storybook zip may hold (default 50 000); more fails the publish. */
  maxZipEntries?: number;
  /**
   * Most uncompressed bytes an uploaded Storybook zip may expand to (default 2 GiB), counted while
   * extracting; more fails the publish. The compressed size is no bound on its own.
   */
  maxUnzippedBytes?: number;
  viewports?: ShelfViewport[];
  adapters?: Record<string, AdapterSnapshot>;
}

const viewportSchema: z.ZodType<ShelfViewport> = z.object({
  name: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

// Strict on purpose: a removed option (`sidebarBg`, #1568) is a validation error, not silently ignored.
const brandThemeSchema: z.ZodType<BrandTheme> = z
  .object({
    accent: z.string(),
    accentContrast: z.string().optional(),
    ring: z.string().optional(),
    surface: z.object({
      base: z.string(),
      card: z.string(),
      muted: z.string().optional(),
      subtle: z.string().optional(),
    }),
    text: z.object({ primary: z.string(), secondary: z.string(), muted: z.string().optional() }),
    border: z.string(),
    borderSubtle: z.string().optional(),
    status: z.object({
      approved: z.string(),
      new: z.string(),
      rejected: z.string(),
      info: z.string().optional(),
    }),
    topbarBg: z.string().optional(),
    radius: z.string().optional(),
    radiusSm: z.string().optional(),
    shadow: z.string().optional(),
  })
  .strict();

const adapterSnapshotSchema: z.ZodType<AdapterSnapshot> = z.object({
  name: z.string(),
  version: z.string(),
  description: z.string().optional(),
  kind: z.string(),
  category: z.enum([
    "database",
    "storage",
    "capture-runner",
    "capture-queue",
    "design",
    "notifier",
  ]),
});

/** An `https:` URL or a path on this server (one leading `/`, never `//`). */
const PUBLIC_LINK_HREF = /^(?:https:\/\/[^\s]+|\/(?!\/)[^\s]*)$/u;

const authPublicLinkSchema: z.ZodType<AuthPublicLink> = z.object({
  href: z.string().regex(PUBLIC_LINK_HREF, "must be an https URL or a path starting with /"),
  label: z.string().min(1),
});

const authUiConfigSchema: z.ZodType<AuthUiConfig> = z.object({
  title: z.string().min(1).optional(),
  subtitle: z.string().optional(),
  passwordLabel: z.string().min(1).optional(),
  passwordPlaceholder: z.string().optional(),
  submitLabel: z.string().min(1).optional(),
  ssoLabelTemplate: z.string().min(1).optional(),
  helpText: z.string().optional(),
  publicLink: authPublicLinkSchema.optional(),
  footerText: z.string().optional(),
});

/** Zod schema validating `notifications.config`. */
export const notificationsConfigSchema: z.ZodType<NotificationsConfig> = z.object({
  fromEmail: z.string().min(1).optional(),
  fromName: z.string().min(1).optional(),
  footerText: z.string().min(1).optional(),
  slackUsername: z.string().min(1).optional(),
});

/** Most trusted hops `trustProxy` may count (a longer proxy chain is a misconfiguration). */
const MAX_TRUSTED_HOPS = 10;

/** Shape of one `trustProxy` entry: an IPv4/IPv6 address with an optional prefix length. */
const TRUSTED_PROXY_PATTERN = /^[\da-f:.]+(?:\/\d{1,3})?$/iu;

/**
 * Map a `SHELF_TRUST_PROXY` environment value to {@link ShelfConfig.trustProxy}: unset, empty, `false`
 * or `0` is off; `fly` is Fly.io; digits are a hop count; anything else is a comma-separated list
 * of IPs or CIDRs (checked by {@link validateConfig}).
 */
export function parseTrustProxy(raw?: string): TrustProxy | undefined {
  const value = raw?.trim() ?? "";
  if (value === "" || value === "false" || value === "0") {
    return undefined;
  }
  if (value === "fly") {
    return "fly";
  }
  if (/^\d+$/u.test(value)) {
    return Number(value);
  }
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

const trustedProxyEntry = z.string().regex(TRUSTED_PROXY_PATTERN, "an IP address or CIDR");

const trustProxySchema: z.ZodType<TrustProxy> = z.union([
  z.number().int().min(1).max(MAX_TRUSTED_HOPS),
  z.literal("fly"),
  z.array(trustedProxyEntry).min(1, "at least one IP address or CIDR"),
]);

/**
 * Shortest accepted `SHELF_SECRET` and `SHELF_ADMIN_TOKEN` (32 characters, 128 bits or more for a
 * generated value). `previousSecret` is exempt, so a shorter secret can still be rotated away.
 */
export const MIN_SECRET_LENGTH = 32;

/** The refusal of a short secret: it names the setting and the minimum, never the value. */
export function shortSecretMessage(name: string): string {
  return `${name} must be at least ${MIN_SECRET_LENGTH} characters (generate one with \`openssl rand -hex 32\`)`;
}

/** A secret of at least {@link MIN_SECRET_LENGTH} characters, refused under its setting's name. */
function longSecret(name: string): z.ZodString {
  return z.string().min(MIN_SECRET_LENGTH, shortSecretMessage(name));
}

/** Zod schema validating the shelf-level configuration. */
export const shelfConfigSchema: z.ZodType<ShelfConfig> = z
  .object({
    outbound: z
      .object({
        allowHosts: z
          .array(
            z
              .string()
              .min(1)
              .refine(
                (entry) => parseOutboundHost(entry).ok,
                "an exact host or host:port: no wildcard, scheme, path, CIDR range or metadata host",
              ),
          )
          .optional(),
        allowHttp: z.boolean().optional(),
      })
      .strict()
      .optional(),
    secret: longSecret("SHELF_SECRET").optional(),
    previousSecret: z.string().min(1).optional(),
    migrateCredentialsOnBoot: z.boolean().optional(),
    adminToken: longSecret("SHELF_ADMIN_TOKEN").optional(),
    publishedBaseDomain: z.string().optional(),
    storybookHosting: storybookHostingSchema.optional(),
    // oxlint-disable-next-line typescript/no-deprecated -- z.string().url() kept for zod v3 API compat
    publicBaseUrl: z.string().url().optional(),
    trustProxy: trustProxySchema.optional(),
    scratchDir: z.string().optional(),
    purgeTtlDays: z.number().int().positive().optional(),
    branchTtlDays: z.number().int().positive().nullable().optional(),
    insightsTtlDays: z.number().int().positive().nullable().optional(),
    aiUsageTtlDays: z.number().int().positive().nullable().optional(),
    expiredAuthTtlDays: z.number().int().positive().nullable().optional(),
    branchGcIntervalMs: z.number().int().positive().optional(),
    maxUploadBytes: z.number().int().positive().optional(),
    serverTiming: z.boolean().optional(),
    updateCheck: z.boolean().optional(),
    publishedCompression: z.boolean().optional(),
    supersedeOnCreate: z.boolean().optional(),
    captureAssets: z
      .object({
        cacheMaxAgeSeconds: z.number().int().min(0).max(MAX_CAPTURE_ASSET_CACHE_SECONDS).optional(),
      })
      .strict()
      .optional(),
    offline: z
      .object({ maxOfflineDays: z.number().int().positive().max(365).optional() })
      .strict()
      .optional(),
    maxInlineUnzipSize: z.number().int().min(0).optional(),
    maxZipEntries: z.number().int().positive().optional(),
    maxUnzippedBytes: z.number().int().positive().optional(),
    viewports: z.array(viewportSchema).min(1, "at least one viewport required").optional(),
    adapters: z.record(z.string(), adapterSnapshotSchema).optional(),
  })
  .strict()
  .superRefine((config, ctx) => {
    if (config.publishedBaseDomain !== undefined && config.storybookHosting !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["storybookHosting"],
        message:
          "publishedBaseDomain and storybookHosting are both set; use storybookHosting only (ADR 0051)",
      });
    }
    if (config.previousSecret !== undefined && config.secret === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["previousSecret"],
        message: "previousSecret requires secret",
      });
    }
    if (config.previousSecret !== undefined && config.previousSecret === config.secret) {
      ctx.addIssue({
        code: "custom",
        path: ["previousSecret"],
        message: "previousSecret must differ from secret",
      });
    }
  });

/** Zod schema validating the UI branding configuration. */
export const uiConfigSchema: z.ZodType<UIConfig> = z
  .object({
    name: z.string().optional(),
    // oxlint-disable-next-line typescript/no-deprecated -- z.string().url() kept for zod v3 API compat
    logo: z.string().url().optional(),
    // Accepted but ignored (see UIConfig.favicon) so existing configs keep
    // validating under .strict().
    // oxlint-disable-next-line typescript/no-deprecated -- z.string().url() kept for zod v3 API compat
    favicon: z.string().url().optional(),
    lightTheme: brandThemeSchema.optional(),
    darkTheme: brandThemeSchema.optional(),
    auth: authUiConfigSchema.optional(),
  })
  .strict();

/**
 * Parse and validate a raw shelf-level configuration object.
 *
 * @param config - Unvalidated configuration record.
 * @returns The validated shelf configuration.
 */
export function validateConfig(config: Record<string, unknown>): ShelfConfig {
  const result = shelfConfigSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid ShelfConfig: ${issues}`);
  }
  const hosting = result.data.storybookHosting;
  return hosting === undefined
    ? result.data
    : { ...result.data, storybookHosting: checkedHosting(hosting) };
}

/** {@link validateStorybookHosting}, with its reason in the same `Invalid ShelfConfig` form. */
function checkedHosting(hosting: StorybookHostingConfig): StorybookHostingConfig {
  try {
    return validateStorybookHosting(hosting);
  } catch (error) {
    throw new Error(`Invalid ShelfConfig: ${(error as Error).message}`, { cause: error });
  }
}

/**
 * Parse and validate a raw UI branding configuration object.
 *
 * @param config - Unvalidated UI configuration record.
 * @returns The validated UI configuration.
 */
export function validateUiConfig(config: Record<string, unknown>): UIConfig {
  const result = uiConfigSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid UIConfig: ${issues}`);
  }
  return result.data;
}

/** Testing options: what renders, how many run at once, and how screenshots are compared. */
export interface ShelfTestingOptions {
  /** Pure renderer. Required: `testing` without a `runner` throws. */
  runner: CaptureRunner;
  /** Jobs this instance runs at once; auto-sized from CPU and memory when unset. */
  concurrency?: number;
  /**
   * Retries after a first failed attempt before a capture job fails for good (default 2: three
   * attempts). One limit covers failed attempts, lost leases and forked-child crashes.
   */
  retries?: number;
  /**
   * Lease of a job of the database queue, in seconds (default 300: 5 minutes). A running job
   * renews it on a heartbeat (every `min(30 s, lease / 3)`) and on progress, so a stage that prints
   * nothing is not redelivered while its process lives; a crashed holder's job is claimed by
   * another instance once the lease runs out, so a shorter lease recovers crashes sooner.
   */
  leaseSeconds?: number;
  /**
   * Longest one job (capture, publish or notify) may run, in seconds (default 7200). Past it the
   * job's lease is no longer renewed and its work is aborted; the lease then runs out and the job
   * is redelivered or, on its last attempt, failed (a capture build ends `failed`, never
   * `cancelled`). A hung phase can no longer hold a job, and its slot, forever.
   */
  maxJobSeconds?: number;
  /**
   * Module run in a forked capture child (it calls `runCaptureChild` from `@storyshelf/core/capture`).
   * The app consumes the queue and pushes each job to the child over IPC. Needs `runner`, which
   * serves as the in-process fallback.
   */
  workerEntry?: string;
  /**
   * Split a big build across the queue: captures (story x viewport x engine) per shard. A build of
   * up to twice this size still renders in one piece. Unset keeps every build in one job. Needs
   * `runner`. With `workerEntry` the forked child plans and renders shards and puts them on the
   * database queue itself.
   */
  shardSize?: number;
  /**
   * Alias of the top-level `storybookUrlRateLimit` option (ADR 0051, decision 10); the top-level
   * value wins when both are set.
   */
  storybookUrlRateLimit?: number;
  /**
   * Where captures run. `auto` (default) forks when `workerEntry` is set and the host can afford
   * a second process; `in-process` never forks; `fork` forks regardless of the host and fails at
   * boot if it cannot.
   */
  mode?: "auto" | "in-process" | "fork";
  /**
   * Operator veto of story switching (ADR 0052, decision 2). `false` forbids a project's
   * `switchStories` setting for the whole server; unset or `true` leaves the choice to each
   * project (the setting itself defaults to off).
   */
  switchStories?: boolean;
  /** Screenshot comparison, shared by capture and the re-diff endpoint. */
  compare?: ShelfCompareOptions;
  /** Image library selection; see {@link ShelfImagesOptions}. */
  images?: ShelfImagesOptions;
  /**
   * Clock and timers of the database job queue. Tests inject a manual clock so lease and poll
   * transitions do not depend on wall time; production leaves it unset (`Date.now` and the global
   * timers).
   */
  queueClock?: {
    now: () => number;
    timers: {
      setTimeout(callback: () => void, ms: number): unknown;
      clearTimeout(handle: unknown): void;
    };
  };
}

/** Notification options: who can deliver, over which transport, with what branding. */
export interface ShelfNotificationsOptions {
  /**
   * Provider adapters (Slack, Teams, email, ...); a channel's `provider` must name one of these.
   * An array lists exactly these; a function `(builtIn) => list` adds, replaces or filters the
   * built-in notifiers; `false` wires none (ADR 0049).
   */
  notifiers?: IntegrationOption<NotifierProvider>;
  /**
   * Email transports, chosen like `notifiers`: an array, a function of the built-ins, or `false`
   * (ADR 0049). Resolved and checked at startup; the app does not use the list yet.
   */
  email?: IntegrationOption<EmailSender>;
  /**
   * VAPID identity for web push (ADR 0048; `vapidConfigFromEnv` reads `SHELF_VAPID_*`). Set ⇒ push
   * on, after the key pair checks out at boot; absent ⇒ off (the push routes answer 404).
   */
  vapid?: VapidConfig;
  /** Email transport. Listed here so its setup/teardown/validation hooks run with the app's. */
  emailSender?: EmailSender;
  /** Site-wide brand and sender settings for outgoing notifications. */
  config?: NotificationsConfig;
}

/** Comparison options. */
export interface ShelfCompareOptions {
  /**
   * Worker threads for pixel diffs: default CPU count minus one (min 1), `0` diffs on the main
   * thread. Takes precedence over `SHELF_DIFF_WORKERS`.
   */
  threads?: number;
}

/** Image-handling options: which library decodes, encodes and resizes the PNGs. */
export interface ShelfImagesOptions {
  /**
   * Image library for diffs, diff overlays and AI thumbnails: `"pngjs"` (default, pure JavaScript,
   * runs anywhere) or `"sharp"` (native, several times faster on large PNGs; needs the optional
   * `sharp` package installed). Falls back to `SHELF_IMAGE_ENGINE`. The pixel comparison is
   * pixelmatch either way, so verdicts match.
   */
  engine?: "pngjs" | "sharp";
}

/** Adapter and configuration options for creating the shelf router. */
export interface ShelfOptions {
  database: DatabaseAdapter;
  storage: StorageAdapter;
  /**
   * Testing (render + diff in the background). Absent means Storybook hosting only: no renderer,
   * no queue, and the tuning below is unreachable rather than silently ignored.
   */
  testing?: ShelfTestingOptions;
  /**
   * Accept skipped builds (ADR 0044): `GET …/builds/skip-source` and `POST …/builds/skipped`. Off by
   * default, and then both answer 404 as if they did not exist, so a release can ship the readers of
   * the `skipped` status before any server writes it (ADR 0053, decision 5). The release after the
   * readers turns the default on and removes the option. Needs `testing`; without it the routes
   * answer 404 either way.
   */
  skippedBuilds?: boolean;
  /**
   * Requests per minute one client IP may make to the signed Storybook URL route, `/_s/<token>/*`,
   * and to the read-grant route, `/_r/<token>/*`, which share one bucket (ADR 0007, decision 5;
   * ADR 0051, decision 10). Default 6000, enough for a render fetching thousands of assets from one
   * farm IP; a larger farm behind one address raises it. Over the limit the routes answer `429`
   * before they look at the token, so the answer says nothing about a token's validity. Replaces
   * `testing.storybookUrlRateLimit`, which stays as an alias, and works without `testing`.
   */
  storybookUrlRateLimit?: number;
  auth?: Auth;
  /** AI insights surface (ADR 0016). Set ⇒ AI on site-wide; absent ⇒ off. */
  ai?: Ai;
  /**
   * Design-tool providers (Figma, …) that resolve links, metadata and previews: an array (exactly
   * these), a function `(builtIn) => list`, or `false` for none (ADR 0049).
   */
  design?: IntegrationOption<DesignProvider>;
  /** Notification subsystem: providers, the email transport, and shared brand/sender settings. */
  notifications?: ShelfNotificationsOptions;
  /**
   * Server-wide git connections and approved repository links managed by configuration (ADR 0054,
   * decision 9): `githubApp(...)`, `gitlabGroup(...)` or `gitFromEnv(env)` from
   * `@storyshelf/core/integrations`. A configured connection wins over a stored one with its id.
   */
  git?: ShelfGitOptions;
  logger?: Logger;
  ui?: UIConfig;
  config?: ShelfConfig;
  /**
   * Externally-managed observability SDK handle (e.g. from
   * `initObservabilityFromEnv`). Structural — core never imports the
   * observability package. Flushed on `app.lifecycle.teardown()`.
   */
  observability?: ObservabilityHandle;
}

/** Notification options after {@link resolveShelfOptions}: every integration group is a list. */
export interface ResolvedNotificationsOptions extends Omit<
  ShelfNotificationsOptions,
  "notifiers" | "email"
> {
  notifiers?: NotifierProvider[];
  email?: EmailSender[];
}

/**
 * `ShelfOptions` after {@link resolveShelfOptions}: the integration groups are resolved, once, into
 * the lists the app registers. `resolveShelfOptions` always sets them; they stay optional so a
 * hand-built options object (tests, embedders) reads as "none".
 */
export interface ResolvedShelfOptions extends Omit<ShelfOptions, "design" | "notifications"> {
  /** Design providers offered to projects: registered and available (issue #1126). */
  design?: DesignProvider[];
  /** `notifiers` holds only available providers (issue #1126). */
  notifications?: ResolvedNotificationsOptions;
  /**
   * Every integration kind with its standing (available, unavailable with a reason, or turned off),
   * for the System page and deep health. Absent on a hand-built options object.
   */
  integrations?: readonly IntegrationStatus[];
}

/**
 * Shutdown hook for an externally-managed observability SDK.
 * Structural so core stays dependency-free.
 */
export interface ObservabilityHandle {
  /** Flush exporters and release SDK resources. Must be idempotent. */
  shutdown(): Promise<void>;
}
export {
  DEFAULT_SCRATCH_DIR,
  resolveShelfOptions,
  sequentialTransactionsWarning,
} from "./options.ts";
export { ALLOW_SERVERLESS_ENV, assertServerless, isServerlessHost } from "./serverless.ts";
export {
  ALLOW_OLD_NAMES_ENV,
  OLD_NAMES_ALLOWED_MESSAGE,
  oldNamesAllowedFields,
  readS3Bucket,
  readSetting,
  refuseRemovedSettings,
  refuseRenamedSettings,
  removedSettingsIn,
  RemovedSettingError,
  REMOVED_SETTINGS,
  renamedSettingsIn,
  RENAMED_SETTINGS,
  RenamedSettingError,
  UNPREFIXED_ALLOWED,
  type RemovedSetting,
  type RenamedSetting,
  type SettingName,
  type SettingRemoval,
  type SettingRename,
  type SettingsEnv,
} from "./env-settings/index.ts";
