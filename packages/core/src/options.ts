/**
 * Resolves `ShelfOptions` once at boot: validates `testing.compare`, fills the scratch default and
 * resolves the integration groups.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  notificationsConfigSchema,
  type ResolvedShelfOptions,
  type ShelfOptions,
} from "./config.ts";
import { assertPortalOutsideContentHosts, storybookHostingOf } from "./content-hosts.ts";
import { offerIntegrations } from "./integrations/availability.ts";
import { BUILT_IN_INTEGRATIONS } from "./integrations/built-in.ts";
import { assertGitOptions } from "./integrations/git/connections/define.ts";
import { resolveShelfIntegrations } from "./integrations/index.ts";
import { validateStorybookHosting } from "./storybook-hosting.ts";

/** Where capture scratch lives when `config.scratchDir` is not set. */
export const DEFAULT_SCRATCH_DIR: string = join(tmpdir(), "storyshelf");

/**
 * Validate and complete the options.
 *
 * - `testing.compare.threads` must be a non-negative integer.
 * - `notifications.config` must match its schema (it used to live in `ShelfConfig`, which validated it).
 * - `config.scratchDir` defaults to {@link DEFAULT_SCRATCH_DIR}: publishing extracts zips there,
 *   with or without `testing`.
 * - `design`, `notifications.notifiers` and `notifications.email` resolve to lists against the
 *   built-in integrations (ADR 0049); a broken provider or a repeated provider kind throws. Only
 *   available providers stay in `design` and `notifiers`; `integrations` reports every kind.
 */
export function resolveShelfOptions(options: ShelfOptions): ResolvedShelfOptions {
  assertThreads(options.testing?.compare?.threads);
  assertTestingProcess(options.testing);
  assertStorybookUrlRateLimit(options.storybookUrlRateLimit, "storybookUrlRateLimit");
  assertStorybookHosting(options);
  assertTestingBackable(options);
  assertIntegrationOptions(options);
  const resolved = withIntegrations(options);
  if (options.config?.scratchDir !== undefined) {
    return resolved;
  }
  return { ...resolved, config: { ...options.config, scratchDir: DEFAULT_SCRATCH_DIR } };
}

/** The notification settings and the configured git connections and links (ADR 0054). */
function assertIntegrationOptions(options: ShelfOptions): void {
  assertNotificationsConfig(options.notifications?.config);
  assertGitOptions(options.git ?? {});
}

/**
 * `options` with its integration groups resolved into lists, keeping only the providers the server
 * can deliver (issue #1126); the rest are reported in `integrations`.
 */
function withIntegrations(options: ShelfOptions): ResolvedShelfOptions {
  const resolved = resolveShelfIntegrations({
    notifiers: options.notifications?.notifiers,
    email: options.notifications?.email,
    design: options.design,
  });
  const { notifiers, design, statuses } = offerIntegrations(resolved, BUILT_IN_INTEGRATIONS);
  return {
    ...options,
    design,
    notifications: { ...options.notifications, notifiers, email: resolved.email },
    integrations: statuses,
  };
}

/**
 * A `testing` instance renders here, so it needs a database a long-running server can keep.
 */
function assertTestingBackable(options: ShelfOptions): void {
  if (options.testing === undefined) {
    return;
  }
  if (options.database.metadata.supportsTesting === false) {
    throw new Error(
      `The ${options.database.metadata.name} database cannot back testing: it is reachable only ` +
        `from a platform that ends the process after each request, so nothing would run capture ` +
        `jobs. Remove the testing option to host Storybooks only, or use a network database ` +
        `(Turso, Postgres, MySQL, SQLite on a volume).`,
    );
  }
}

/**
 * A warning to log when `testing` runs on a database whose transactions are only sequential (Neon
 * over HTTP): the queue then ends a single-flight job and starts its successor in two steps, so a
 * crash between them can lose a queued rerun. `undefined` when there is nothing to say.
 */
export function sequentialTransactionsWarning(options: ShelfOptions): string | undefined {
  if (options.testing === undefined || options.database.metadata.transactions !== "sequential") {
    return undefined;
  }
  return (
    `The ${options.database.metadata.name} database runs transactions one statement at a time, ` +
    `so a crash while a capture job ends can lose a queued rerun of its build. Use a database ` +
    `with real transactions (Postgres over a socket, Turso, MySQL, SQLite on a volume) for testing.`
  );
}

function assertTestingProcess(testing: ShelfOptions["testing"]): void {
  assertHasRunner(testing);
  if (testing?.mode === "fork" && testing.workerEntry === undefined) {
    throw new Error('testing.mode "fork" requires testing.workerEntry');
  }
  assertShardSize(testing);
  assertTestingNumbers(testing);
}

/** `testing: {}` from JavaScript (or a cast) has no runner, whatever the type says. */
function assertHasRunner(testing: { runner?: unknown } | undefined): void {
  if (testing !== undefined && testing.runner === undefined) {
    throw new Error("testing requires testing.runner");
  }
}

/** Numeric `testing` options: concurrency, retries and the Storybook URL rate limit. */
function assertTestingNumbers(testing: ShelfOptions["testing"]): void {
  assertConcurrency(testing?.concurrency);
  assertRetries(testing?.retries);
  assertLeaseSeconds(testing?.leaseSeconds);
  assertMaxJobSeconds(testing?.maxJobSeconds);
  assertStorybookUrlRateLimit(testing?.storybookUrlRateLimit, "testing.storybookUrlRateLimit");
}

/** A whole number of requests per minute; `0` would refuse every render. */
function assertStorybookUrlRateLimit(limit: number | undefined, name: string): void {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw new Error(
      `${name} must be a positive whole number of requests per minute, got ${String(limit)}`,
    );
  }
}

/** Retries are counted after the first attempt: `0` runs a job once. */
function assertRetries(retries: number | undefined): void {
  if (retries !== undefined && (!Number.isInteger(retries) || retries < 0)) {
    throw new Error(`testing.retries must be a non-negative integer, got ${String(retries)}`);
  }
}

/** A lease must be a positive length: `0` would expire every job at once. */
function assertLeaseSeconds(seconds: number | undefined): void {
  if (seconds !== undefined && (!Number.isFinite(seconds) || seconds <= 0)) {
    throw new Error(
      `testing.leaseSeconds must be a positive number of seconds, got ${String(seconds)}`,
    );
  }
}

/** A positive number of seconds; `0` would abandon every job at once. */
function assertMaxJobSeconds(seconds: number | undefined): void {
  if (seconds !== undefined && (!Number.isFinite(seconds) || seconds <= 0)) {
    throw new Error(
      `testing.maxJobSeconds must be a positive number of seconds, got ${String(seconds)}`,
    );
  }
  // Node runs a timer longer than 2^31 - 1 ms after 1 ms, which would abandon every job at once.
  if (seconds !== undefined && seconds * 1000 > MAX_TIMER_MS) {
    throw new Error(
      `testing.maxJobSeconds must be at most ${String(Math.floor(MAX_TIMER_MS / 1000))} seconds (about 24 days), got ${String(seconds)}`,
    );
  }
}

/** The longest delay Node's timers keep (2^31 - 1 ms). */
const MAX_TIMER_MS = 2_147_483_647;

/** `0` would deadlock the consumer. */
function assertConcurrency(concurrency: number | undefined): void {
  if (concurrency !== undefined && (!Number.isInteger(concurrency) || concurrency < 1)) {
    throw new Error(`testing.concurrency must be a positive integer, got ${String(concurrency)}`);
  }
}

function assertShardSize(testing: ShelfOptions["testing"]): void {
  const size = testing?.shardSize;
  if (size === undefined) {
    return;
  }
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(`testing.shardSize must be a positive integer, got ${String(size)}`);
  }
  if (testing?.runner === undefined) {
    throw new Error("testing.shardSize requires testing.runner (workers set their own shardSize)");
  }
}

function assertThreads(threads: number | undefined): void {
  if (threads !== undefined && (!Number.isInteger(threads) || threads < 0)) {
    throw new Error(
      `testing.compare.threads must be a non-negative integer, got ${String(threads)}`,
    );
  }
}

function assertNotificationsConfig(config: unknown): void {
  if (config === undefined) {
    return;
  }
  const result = notificationsConfigSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid notifications.config: ${issues}`);
  }
}

/**
 * The boot refusals of ADR 0051, decision 1, that need more than the hosting object: `sandboxed` and
 * `subdomain` mint grants, so with sign-in on they need the server `secret`; `subdomain` also needs
 * the configured portal origin (`publicBaseUrl`), served over https (a `localhost` name may use http),
 * a base domain that does not swallow the portal host, and, with sign-in on, an auth engine that
 * issues the `__Host-` session cookie (decision 9). A broken value stops boot; it never falls back
 * to `trusted`.
 */
function assertStorybookHosting(options: ShelfOptions): void {
  assertPublicBaseUrl(options.config?.publicBaseUrl);
  const hosting = storybookHostingOf(options.config);
  if (hosting === undefined || hosting.mode === "trusted") {
    return;
  }
  if (options.auth !== undefined && !options.config?.secret) {
    throw new Error(
      `storybookHosting.mode "${hosting.mode}" needs config.secret when sign-in is on: read grants are signed with it`,
    );
  }
  if (hosting.mode === "subdomain") {
    // Also checks a deprecated `publishedBaseDomain` read as the alias (decision 6).
    const { baseDomain = "" } = validateStorybookHosting(hosting);
    assertSubdomainHosting(options, baseDomain);
  }
}

/**
 * `config.publicBaseUrl` is an origin: StoryShelf is served at the root of its host, and
 * reverse-proxy path-prefix hosting is not supported (#279). A URL with a path, query or fragment
 * stops boot with the fix named, rather than being trimmed or kept and producing links that miss.
 */
function assertPublicBaseUrl(value: string | undefined): void {
  const text = value?.trim();
  if (text === undefined || text === "") {
    return;
  }
  const url = new URL(text);
  // `URL.search` and `URL.hash` hide an empty `?` or `#`, so the delimiters are read from the text
  // (not sliced at the origin's length: an internationalized host serializes longer than it is typed).
  const delimited = /[?#]/u.test(text);
  if (url.username !== "" || url.password !== "" || url.pathname !== "/" || delimited) {
    throw new Error(
      `config.publicBaseUrl must be an origin (${url.origin}): StoryShelf is served at the root of its host, so a path, query, fragment or credentials are not supported, and path-prefix hosting is not supported. Route the whole host, or a subdomain, to StoryShelf`,
    );
  }
}

/** Whether a host name is a loopback name a browser treats as a secure context over http. */
function isLocalhostName(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost");
}

/** The `subdomain` rules of decision 1 and decision 9 that need the portal origin and the auth engine. */
function assertSubdomainHosting(options: ShelfOptions, baseDomain: string): void {
  const portal = options.config?.publicBaseUrl;
  if (!portal) {
    throw new Error(
      `storybookHosting.mode "subdomain" needs config.publicBaseUrl: the portal origin content hosts redirect to`,
    );
  }
  const url = new URL(portal);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalhostName(url.hostname))) {
    throw new Error(
      `storybookHosting.mode "subdomain" needs an https config.publicBaseUrl: the portal session cookie is __Host- prefixed, which browsers accept over https only (or on a localhost name)`,
    );
  }
  assertPortalOutsideContentHosts(portal, baseDomain);
  if (options.auth !== undefined && options.auth.hostSessionCookie !== true) {
    throw new Error(
      `storybookHosting.mode "subdomain" needs the auth engine to issue the __Host- session cookie: create it with createShelfAuth({ hostSessionCookie: true })`,
    );
  }
}
