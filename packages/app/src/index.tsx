import { OpenAPIHono } from "@hono/zod-openapi";
import {
  AdapterLifecycleError,
  adapterSourcesOf,
  validateBootAssembly,
} from "@storyshelf/core/adapter/setup";
import {
  assertServerless,
  resolveShelfOptions,
  sequentialTransactionsWarning,
} from "@storyshelf/core/config";
import type { ResolvedShelfOptions, ShelfConfig, ShelfOptions } from "@storyshelf/core/config";
import type { Logger } from "@storyshelf/core/logger";
/**
 * StoryShelf app: compose database, storage, capture, auth, and notifier
 * adapters into a complete self-hosted visual-testing Hono app.
 */
import { createInstrumentedDatabase, createInstrumentedStorage } from "@storyshelf/core/telemetry";
import {
  configureOutbound,
  STORYBOOK_EXCHANGE_PREFIX,
  STORYBOOK_READ_PREFIX,
  STORYBOOK_TOKEN_PREFIX,
} from "@storyshelf/core/utils";
import type { Context } from "hono";
import { requestId } from "hono/request-id";
import { apiDocsPage } from "./api-docs-page.ts";
import { noteAppConstructed } from "./app-count.ts";
import type {
  ShelfApp,
  ShelfAppMode,
  ShelfAppOptions,
  ShelfContext,
  ShelfRouter,
} from "./app-types.ts";
import { runBootTasks } from "./boot-tasks.ts";
import { gitConnectionsOf } from "./git-connections.ts";
import { setupJobs, type JobsWiring } from "./jobs-setup.ts";
import { attachLifecycle, type LifecycleCell } from "./lifecycle.ts";
import { mountErrorHandlers, rejectInvalidRequest } from "./middleware/api-errors.ts";
import { requestBodyLimit } from "./middleware/body-limit.ts";
import { createClientIpResolver } from "./middleware/client-ip.ts";
import { compression } from "./middleware/compression.ts";
import { createHttpMiddleware } from "./middleware/http-telemetry.ts";
import {
  authGate,
  forbiddenPage,
  notFoundPage,
  createRateLimiter,
  hostDispatch,
  securityHeaders,
  requireProjectVisible,
  requireReview,
  requireTesting,
  rateLimitKey,
  readOnlyWrites,
  requestLogging,
  resolveRequestUser,
  sameSiteWrites,
  storeScope,
} from "./middleware/index.ts";
import { linkHeader } from "./middleware/link-header.ts";
import { isHealthRead, signedInImageRead } from "./middleware/rate-limit.ts";
import { serverTiming } from "./middleware/server-timing.ts";
import { setupGate, type MiddlewareWiring } from "./middleware/setup-gate.ts";
import type { StoreScopeDeps } from "./middleware/store-scope.ts";
import { packageVersion } from "./package-version.ts";
import type { ServerConfigView } from "./pages/admin-server-config.tsx";
import { registerAdminDefaults } from "./routers/admin-defaults.ts";
import { registerAdminGit } from "./routers/admin-git.ts";
import { registerAdminInvites } from "./routers/admin-invites.tsx";
import { registerAdminPages } from "./routers/admin-pages.ts";
import { registerPublicOriginRoutes } from "./routers/admin-public-origin.tsx";
import { registerAdmin } from "./routers/admin.ts";
import { registerAssets } from "./routers/assets.ts";
import { registerAttemptPages } from "./routers/attempt-pages.tsx";
import { registerEngineAuth } from "./routers/auth.ts";
import { registerBaselines } from "./routers/baselines.ts";
import { registerBuilds } from "./routers/builds.ts";
import { registerConnections } from "./routers/connections.ts";
import { registerHealth, type HealthDeps } from "./routers/health.ts";
import { registerInsightFragments } from "./routers/insights-ui.tsx";
import { registerInsights } from "./routers/insights.ts";
import { registerLabels } from "./routers/labels.ts";
import { registerLinks } from "./routers/links.ts";
import { registerMedia } from "./routers/media.ts";
import { registerMembers } from "./routers/members.ts";
import {
  registerNotificationChannels,
  registerSystemChannels,
} from "./routers/notification-channels.ts";
import { registerNotificationSubscriptions } from "./routers/notification-subscriptions.ts";
import { registerPreviewToken } from "./routers/preview-token.ts";
import { registerProfile } from "./routers/profile.ts";
import { registerProjects } from "./routers/projects.ts";
import { registerPush } from "./routers/push.ts";
import { registerReadGrants } from "./routers/read-grants.ts";
import { registerReviewForms } from "./routers/review-forms.ts";
import { registerSignedStorybook } from "./routers/signed-storybook.ts";
import { STORY_STATUS_PATH, storyStatusNoStore } from "./routers/story-status.ts";
import { registerStorybook } from "./routers/storybook.ts";
import { registerTokens } from "./routers/tokens.ts";
import { registerUiPages } from "./routers/ui.ts";
import { registerWebhooks } from "./routers/webhooks.ts";
import { registerWellKnown } from "./routers/well-known.ts";
import { markRouteClasses } from "./routes/openapi-classes.ts";
import { mountCsrf } from "./routes/write-protection.ts";
import { resolveRuntime, type ServerRuntime } from "./runtime.ts";

/**
 * Fail fast on third-party adapters that cannot satisfy their slot.
 * Throws before any route or lifecycle hook runs.
 */
function throwOnInvalidAdapters(options: ResolvedShelfOptions): void {
  const invalid = validateBootAssembly(adapterSourcesOf(options));
  if (invalid.length > 0) {
    throw new AdapterLifecycleError("setup", invalid, true);
  }
}

/** Request/capture-path adapters with OTEL wrappers (lifecycle keeps raw ones). */
function instrumentedOptions(options: ResolvedShelfOptions): ResolvedShelfOptions {
  return {
    ...options,
    database: createInstrumentedDatabase(options.database),
    storage: createInstrumentedStorage(options.storage),
  };
}

/** Wire the job queue, its handlers and its consumer, and run the boot tasks that need them. */
function wireQueues(
  scoped: ResolvedShelfOptions,
  runtime: ServerRuntime,
  cell: LifecycleCell,
): JobsWiring {
  const jobs = setupJobs(scoped, runtime);
  if (cell.mode === "serve") {
    // Only a serving app polls the queue and runs boot tasks (git-link sync, replay, backfills).
    cell.consumer = jobs.consumer;
    runBootTasks(cell, scoped, runtime, jobs.buildState);
  }
  return jobs;
}

/**
 * Serverless check (ADR 0006, decision 3): throws on AWS Lambda, warns on Vercel and Netlify. Only
 * an instance with `testing` needs a process that outlives the request.
 */
function warnOnServerless(options: ResolvedShelfOptions, logger: Logger): void {
  const warning = assertServerless(options.testing?.runner !== undefined);
  if (warning) {
    logger.warn(warning);
  }
  if (options.config?.publishedBaseDomain !== undefined) {
    logger.warn(
      'config.publishedBaseDomain is deprecated and is read as storybookHosting: { mode: "subdomain", baseDomain }; the two-level <build>.<slug>.<domain> links are gone (ADR 0051, decision 6). Set storybookHosting and remove publishedBaseDomain before the next minor release.',
    );
  }
  const sequential = sequentialTransactionsWarning(options);
  if (sequential) {
    logger.warn(sequential);
  }
}

/** Attach lifecycle, queue, middleware, routes, and docs to the app. */
function assembleApp(
  app: ShelfApp,
  options: ResolvedShelfOptions,
  scoped: ResolvedShelfOptions,
  mode: ShelfAppMode,
  serverConfig?: ServerConfigView,
): void {
  const runtime = resolveRuntime(options);
  warnOnServerless(options, runtime.logger);
  const cell: LifecycleCell = {
    mode,
    ready: Promise.resolve({ ok: true, failures: [] }),
    settled: null,
  };
  attachLifecycle(app, options, runtime, cell);
  const queues = wireQueues(scoped, runtime, cell);
  wireMiddleware(app, {
    ...runtime,
    ...queues,
    options: scoped,
    getReady: async () => await cell.ready,
  });
  registerAllRoutes(
    app,
    options,
    {
      sources: adapterSourcesOf(options),
      getSettled: () => cell.settled,
      bootTimeMs: Date.now(),
      version: packageVersion(),
      serverConfig,
    },
    runtime.logger,
  );
  registerDocs(app);
}

/**
 * Create the StoryShelf Hono app with all API routes and HTML pages.
 *
 * Adapter `init` hooks kick off eagerly in the background (the constructor
 * stays synchronous). Await `app.lifecycle.setup()` before serving for
 * fail-fast startup, or let the first request gate on settlement. `mode` (default `serve`) is what
 * `storyshelf-server` passes: `migrate` sets only the database up, `tool` runs nothing by itself.
 */
export function createShelfApp(
  rawOptions: ShelfOptions,
  appOptions: ShelfAppOptions = {},
): ShelfApp {
  noteAppConstructed();
  const options = resolveShelfOptions(rawOptions);
  // The runner's image engine; with no `testing` nothing image-related loads (#1365).
  options.testing?.runner.images.configure({
    engine: options.testing.images?.engine,
    threads: options.testing.compare?.threads,
  });
  configureOutbound(options.config?.outbound);
  throwOnInvalidAdapters(options);
  const app = new OpenAPIHono<{ Variables: ShelfContext }>({
    defaultHook: rejectInvalidRequest,
  }) as ShelfApp;
  assembleApp(
    app,
    options,
    instrumentedOptions(options),
    appOptions.mode ?? "serve",
    appOptions.serverConfig,
  );

  return app;
}

/** Attach global middleware: ids, logging, init gate, limits, store scope, auth gate. */
function wireMiddleware(app: ShelfRouter, wiring: MiddlewareWiring): void {
  const { config, logger, getReady } = wiring;
  mountOuterLayer(app, config);
  // OTEL server spans (W3C extraction, route-template naming). Mounted right
  // after requestId so `storyshelf.req_id` resolves; `enduser.id` resolves
  // once storeScope runs downstream. Noop without an SDK.
  app.use(
    "*",
    createHttpMiddleware({ serviceName: "storyshelf", serviceVersion: packageVersion() }),
  );
  mountRequestLog(app, config, logger);
  app.use("*", setupGate(getReady));
  mountTestingGate(app, wiring.options.testing !== undefined);
  mountGuards(app, config, wiring.options);
  mountStoreScope(app, wiring);
  mountPortalBoundary(app, config);
  mountAccessGates(app, wiring.options);
}

/**
 * The request id, then the security headers: outside everything else, so every answer (a refusal,
 * an error, a content host) gets them.
 */
function mountOuterLayer(app: ShelfRouter, config: ShelfConfig): void {
  app.use("*", requestId());
  app.use("*", securityHeaders(config));
}

/**
 * The request log, then the one body limit for every route (#1735): inside the log, so a refusal is
 * recorded, and before every gate and guard, some of which read the body.
 */
function mountRequestLog(app: ShelfRouter, config: ShelfConfig, logger: Logger): void {
  // A Hono-native logger rather than Pino-http, which expects a Node server response (`res.on`)
  // incompatible with Hono's Web `Request`/`Response` model.
  app.use("*", requestLogging(logger));
  app.use("*", requestBodyLimit(config));
}

/**
 * Routes classified `testing` answer 404 without `options.testing` (ADR 0006, decision 8). The
 * story-status route keeps `private, no-store` on that 404 too, so its no-store layer comes first.
 */
function mountTestingGate(app: ShelfRouter, testing: boolean): void {
  app.use(STORY_STATUS_PATH, storyStatusNoStore);
  app.use("*", requireTesting(testing));
}

/**
 * Where a request may come from (ADR 0051): `subdomain` hosting sends a content or alias host to its
 * own router, so it never reaches the portal's gates and routes; and a write that carries a session
 * cookie must come from the portal (decision 9).
 */
function mountPortalBoundary(app: ShelfRouter, config: ShelfConfig): void {
  app.use("*", hostDispatch());
  // Advertise the API on HTML pages (#1506); outside compression, so it lands on the final answer.
  app.use("*", linkHeader());
  // Gzip portal HTML pages and JSON (#868). After hostDispatch, so content and alias hosts, which
  // serve published files with their own handling, never reach it.
  // Server-Timing (#872), opt-in, outside compression so the header lands on the final answer.
  if (config.serverTiming === true) {
    app.use("*", serverTiming(true));
  }
  app.use("*", compression());
  app.use("*", sameSiteWrites(config));
}

/**
 * What the request is allowed to see, inside the request store: a read-only shared account's writes
 * are refused first (#1274); the not-found and forbidden pages (they need to know who is asking)
 * wrap the sign-in gate and the project gates, whose 404s and 403s they dress.
 */
function mountAccessGates(app: ShelfRouter, options: Pick<ResolvedShelfOptions, "auth">): void {
  app.use("*", readOnlyWrites(options.auth));
  app.use("*", notFoundPage());
  app.use("*", forbiddenPage());
  app.use("*", authGate());
  mountProjectGates(app);
}

/**
 * Gates on what a project's routes tell a caller: pages answer 404 to a caller with no role on the
 * project, as for an unknown slug (#497); routes classified `review` answer 404 for a project with
 * review off (ADR 0013, decision 10).
 */
function mountProjectGates(app: ShelfRouter): void {
  app.use("*", requireProjectVisible());
  app.use("*", requireReview());
}

const MINUTE = 60_000;

interface RateLimitRow {
  paths: string[];
  max: number;
  bucket?: string;
  skip?: (c: Context) => boolean | Promise<boolean>;
}

/** Per-path limits; `bucket` gives a route family its own counter (default: shared `api:`). */
const RATE_LIMITS: readonly RateLimitRow[] = [
  { paths: ["/api/v1/tokens/*"], max: 10 },
  { paths: ["/api/v1/webhooks/*"], max: 20 },
  // Auth endpoints ride their own buckets (the store keys by IP, so a prefix
  // keeps login floods from eating the API budget or vice versa).
  { paths: ["/auth/*"], max: 100, bucket: "auth" },
  { paths: ["/api/auth/*"], max: 300, bucket: "engine" },
  {
    paths: [
      "/api/v1/projects/:slug/notification-channels",
      "/api/v1/projects/:slug/notification-channels/:channelId",
    ],
    max: 20,
    bucket: "notify-channels",
  },
  {
    paths: ["/api/v1/projects/:slug/notifications", "/api/v1/projects/:slug/notifications/me"],
    max: 30,
    bucket: "notify-subs",
  },
  {
    paths: [
      "/api/v1/admin/notification-channels",
      "/api/v1/admin/notification-channels/:channelId",
    ],
    max: 20,
    bucket: "notify-admin",
  },
];

/**
 * Requests per minute per client IP for signed-in snapshot-image reads: a review page loads one
 * image per snapshot (hundreds), and reviewers behind one address share the count.
 */
const SNAPSHOT_IMAGE_RATE_LIMIT = 3000;

/** Requests per minute per client IP on the signed Storybook URL route (`storybookUrlRateLimit`, alias `testing.storybookUrlRateLimit`). */
const DEFAULT_STORYBOOK_URL_RATE_LIMIT = 6000;

/**
 * The shared `/api/v1/*` floor, and the bucket of signed-in snapshot-image reads. Health and a
 * signed-in image read are left out of the shared count; an anonymous or token image read stays in it.
 */
function apiLimits(options: Pick<ResolvedShelfOptions, "auth">): RateLimitRow[] {
  const signedInImage = signedInImageRead(options.auth);
  return [
    {
      paths: ["/api/v1/*"],
      max: 100,
      skip: async (c) => isHealthRead(c) || (await signedInImage(c)),
    },
    {
      paths: ["/api/v1/projects/:slug/builds/:buildId/snapshots/:snapshotId/image"],
      max: SNAPSHOT_IMAGE_RATE_LIMIT,
      bucket: "snapshot-images",
      skip: async (c) => !(await signedInImage(c)),
    },
  ];
}

/** Mount rate limits and CSRF guards (abuse floors, not strict protection). */
function mountGuards(app: ShelfRouter, config: ShelfConfig, options: ResolvedShelfOptions): void {
  // One resolver for every bucket: a forwarded header counts only from a trusted proxy (#911).
  const clientIp = createClientIpResolver(config.trustProxy);
  const rateLimit = createRateLimiter(clientIp);
  // A render fetches thousands of assets from one farm IP, so this floor is generous; it counts
  // before the token is looked at and answers 429 alike for any token.
  const signedUrls: RateLimitRow = {
    paths: [
      `${STORYBOOK_TOKEN_PREFIX}*`,
      `${STORYBOOK_READ_PREFIX}*`,
      `${STORYBOOK_EXCHANGE_PREFIX}*`,
    ],
    max:
      options.storybookUrlRateLimit ??
      options.testing?.storybookUrlRateLimit ??
      DEFAULT_STORYBOOK_URL_RATE_LIMIT,
    bucket: "signed-storybook",
  };
  for (const { paths, max, bucket, skip } of [...apiLimits(options), ...RATE_LIMITS, signedUrls]) {
    const keyGenerator = bucket ? rateLimitKey(bucket, clientIp) : undefined;
    for (const path of paths) {
      app.use(path, rateLimit({ windowMs: MINUTE, max, keyGenerator, skip }));
    }
  }
  // CSRF tokens on page writes; the same-origin rule (`sameSiteWrites`) covers every write (#786).
  mountCsrf(app, config.secret);
}

/** What the request-scoped store reads from `options.testing`. */
function testingSettings(
  testing: ResolvedShelfOptions["testing"],
): Pick<StoreScopeDeps, "captureConcurrency" | "leaseSeconds" | "runner"> {
  return {
    captureConcurrency: testing?.concurrency,
    leaseSeconds: testing?.leaseSeconds,
    runner: testing?.runner,
  };
}

/** Mount the request-scoped store (db/storage/config/user/adapters). */
function mountStoreScope(app: ShelfRouter, wiring: MiddlewareWiring): void {
  const {
    options,
    config,
    ui,
    logger,
    authEnabled,
    enqueueCapture,
    captureQueue,
    capturesHere,
    publish,
    cancelBuildJobs,
    buildState,
    design,
    notifiers,
    publicOrigin,
    push,
  } = wiring;
  app.use(
    "*",
    storeScope({
      db: options.database,
      storage: options.storage,
      config,
      ui,
      logger,
      authEnabled,
      testing: options.testing !== undefined,
      skippedBuilds: options.skippedBuilds === true,
      enqueueCapture,
      captureQueue,
      capturesHere,
      publish,
      cancelBuildJobs,
      buildState,
      ...testingSettings(options.testing),
      publicOrigin,
      design,
      notifiers,
      push,
      integrations: options.integrations,
      gitConfiguredLinks: options.git?.links,
      notificationsConfig: options.notifications?.config,
      ai: options.ai,
      gitConnections: gitConnectionsOf(options, config),
      resolveUser: async (c) => await resolveRequestUser(c, options.auth),
    }),
  );
}

/** Register every JSON API router. */
function registerApiRoutes(app: ShelfRouter, health: HealthDeps): void {
  registerProjectRoutes(app);
  registerNotificationRoutes(app);
  registerHealth(app, health);
  registerAdmin(app);
  registerAdminDefaults(app);
}

/** Register the per-project resource routers. */
function registerProjectRoutes(app: ShelfRouter): void {
  registerProjects(app);
  registerBuilds(app);
  registerLabels(app);
  registerLinks(app);
  registerBaselines(app);
  registerMedia(app);
  registerMembers(app);
  registerTokens(app);
  registerWebhooks(app);
  registerInsights(app);
}

/** Register the notification channel and subscription routers. */
function registerNotificationRoutes(app: ShelfRouter): void {
  registerNotificationChannels(app);
  registerNotificationSubscriptions(app);
  registerSystemChannels(app);
  registerPush(app);
}

/** Register the auth flow: engine mount, relying-party documents, profile. */
function registerAuthFlow(app: ShelfRouter, options: ResolvedShelfOptions): void {
  // Auth-gated pages mount only with auth: authEnabled=false mounts zero
  // auth routes. Static imports stay — true lazy loading would need an async
  // createShelfApp, which the sync Hono assembly cannot do.
  if (!options.auth) {
    return;
  }
  registerEngineAuth(app, options.auth);
  registerWellKnown(app, options.auth);
  registerProfile(app, options.auth);
  registerConnections(app);
}

/** The two token routes that read a build without a session: `/_s/` (capture) and `/_r/` (read grant). */
function registerTokenStorybook(app: ShelfRouter): void {
  registerSignedStorybook(app);
  registerReadGrants(app);
}

/** Register HTML pages, assets, and the optional auth flow. */
function registerPageRoutes(
  app: ShelfRouter,
  options: ResolvedShelfOptions,
  health: HealthDeps,
): void {
  registerAuthFlow(app, options);
  registerAssets(app);
  registerStorybook(app);
  registerTokenStorybook(app);
  registerPreviewToken(app);
  registerSystemPages(app, options, health);
  registerUiPages(app);
  registerReviewForms(app);
  registerInsightFragments(app);
  registerAttemptPages(app);
}

/** The site-admin System page, its public-origin routes and System → Git. */
function registerSystemPages(
  app: ShelfRouter,
  options: ResolvedShelfOptions,
  health: HealthDeps,
): void {
  registerAdminPages(app, health, options.auth);
  registerAdminInvites(app, options.auth);
  registerPublicOriginRoutes(app);
  registerAdminGit(app);
}

/** Register every API router and page set, then the error answers that cover them. */
function registerAllRoutes(
  app: ShelfRouter,
  options: ResolvedShelfOptions,
  health: HealthDeps,
  logger: Logger,
): void {
  registerApiRoutes(app, health);
  registerPageRoutes(app, options, health);
  mountErrorHandlers(app, logger);
}

/** The OpenAPI document's info and tag catalog. */
const OPENAPI_CONFIG = {
  openapi: "3.0.0",
  info: {
    title: "StoryShelf API",
    description:
      "REST API for the StoryShelf visual testing platform. JSON endpoints live under /api/v1; HTML pages are served at /.",
    // The release this server is: the bundler's `__PKG_VERSION__`, "0.0.0" from source.
    version: packageVersion(),
  },
  tags: [
    {
      name: "Projects",
      description: "Create and manage projects (one project is one Storybook).",
    },
    {
      name: "Builds",
      description: "Upload Storybook builds, inspect capture attempts, retry, and delete.",
    },
    {
      name: "Review",
      description:
        "Approve or reject snapshots, bulk actions, re-diff, build verdicts, the build changeset and review comments.",
    },
    { name: "Labels", description: "Typed build labels and their link templates." },
    {
      name: "Links",
      description:
        "Link packages to the projects that publish them and see where stories use them.",
    },
    { name: "Baselines", description: "Export and import baselines as a portable zip." },
    {
      name: "Members",
      description: "Project members, roles, and identity-provider group mappings.",
    },
    {
      name: "Insights",
      description: "AI build triage and project health (advisory only; needs AI configured).",
    },
    { name: "Tokens", description: "API tokens used by the CLI and CI." },
    { name: "Webhooks", description: "Signed webhook deliveries for build events." },
    {
      name: "Notifications",
      description: "Email, chat and git notification channels and subscriptions.",
    },
    { name: "Admin", description: "Site-wide administration." },
  ],
} as const;

/** Register the OpenAPI document and interactive docs page. */
function registerDocs(app: ShelfRouter): void {
  // Every operation carries the class of its route (`x-storyshelf-class`), so a client can tell
  // what an instance hides: `testing` routes 404 without `testing`, `review` ones with review off.
  app.get("/api/v1/openapi.json", (c) =>
    c.json(
      markRouteClasses(
        app.getOpenAPIDocument({ ...OPENAPI_CONFIG, tags: [...OPENAPI_CONFIG.tags] }),
      ),
    ),
  );
  app.get("/api/v1/docs", apiDocsPage("/api/v1/openapi.json"));
}

/**
 * Public surface: the app and its types only.
 *
 * `createShelfApp` plus the option/config types needed to call it. Adapter
 * interfaces live under `core/adapter/*`; runtime helpers under `core/logger`,
 * `core/capture`, `core/paths`, `core/urls`; tables and row types
 * under `core/schema`. Importing the barrel must never pull Node-only modules
 * into edge bundles beyond what Hono itself needs.
 */
export { createAuthSystemHook } from "./notify.ts";
export type {
  ShelfOptions,
  ResolvedShelfOptions,
  ShelfTestingOptions,
  ShelfCompareOptions,
  ShelfNotificationsOptions,
  ShelfConfig,
  UIConfig,
  BrandTheme,
  NotificationsConfig,
} from "@storyshelf/core/config";
export {
  createShelfLogger,
  type Logger,
  type LoggerOptions,
  type PinoTransport,
} from "@storyshelf/core/logger";
export type {
  ShelfApp,
  ShelfAppMode,
  ShelfAppOptions,
  ShelfContext,
  ShelfLifecycle,
  ShelfRouter,
} from "./app-types.ts";
export { appsConstructed } from "./app-count.ts";
export {
  defineShelfInstance,
  isShelfInstance,
  type InstanceEnv,
  type ShelfInstance,
  type ShelfInstanceContext,
  type ShelfInstanceFactory,
  type ShelfInstanceHooks,
} from "./instance-definition.ts";
