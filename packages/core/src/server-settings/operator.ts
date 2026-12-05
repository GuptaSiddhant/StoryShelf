/**
 * The operator limits (#1529, #1548) as registry rows. `OPERATOR_SETTINGS` (`config-env.ts`) is the
 * view of the rows that carry an `operator` binding, in this order, which is the docs' order.
 */
import { z } from "zod";
import { daysOrOff, modelId, nonNegativeInt, positiveInt, viewports } from "./schemas.ts";
import type { ServerSetting } from "./types.ts";

/** `MAX_CAPTURE_ASSET_CACHE_SECONDS` (config.ts), restated so the registry imports no option code. */
const MAX_ASSET_CACHE_SECONDS = 3600;

const RETENTION_SETTINGS = [
  {
    key: "retention.purgeTtlDays",
    schema: positiveInt,
    description:
      "Days after which the daily sweep purges finished builds. Unset leaves the build purge off.",
    example: 30,
    secret: false,
    env: ["SHELF_PURGE_TTL_DAYS"],
    operator: { option: "purgeTtlDays", kind: "days", envExample: "30" },
  },
  {
    key: "retention.branchTtlDays",
    schema: daysOrOff,
    default: 30,
    description:
      "Days a branch's baselines are kept after its last build (default 30). `null` keeps them.",
    example: 14,
    secret: false,
    env: ["SHELF_BRANCH_TTL_DAYS"],
    operator: { option: "branchTtlDays", kind: "days-or-off", envExample: "14" },
  },
  {
    key: "retention.insightsTtlDays",
    schema: daysOrOff,
    default: 180,
    description: "Days insight rows are kept (default 180). `null` keeps them.",
    example: 90,
    secret: false,
    env: ["SHELF_INSIGHTS_TTL_DAYS"],
    operator: { option: "insightsTtlDays", kind: "days-or-off", envExample: "90" },
  },
  {
    key: "retention.aiUsageTtlDays",
    schema: daysOrOff,
    default: 400,
    description: "Days AI usage rows are kept (default 400). `null` keeps them.",
    example: 400,
    secret: false,
    env: ["SHELF_AI_USAGE_TTL_DAYS"],
    operator: { option: "aiUsageTtlDays", kind: "days-or-off", envExample: "400" },
  },
  {
    key: "retention.expiredAuthTtlDays",
    schema: daysOrOff,
    default: 7,
    description:
      "Days after expiry that session and verification rows are deleted (default 7). `null` keeps them.",
    example: 7,
    secret: false,
    env: ["SHELF_EXPIRED_AUTH_TTL_DAYS"],
    operator: { option: "expiredAuthTtlDays", kind: "days-or-off", envExample: "7" },
  },
] as const satisfies readonly ServerSetting[];

const UPLOAD_SETTINGS = [
  {
    key: "uploads.maxBytes",
    schema: positiveInt,
    default: 1024 ** 3,
    description: "Largest upload the server accepts, in bytes (default 1 GiB).",
    example: 500_000_000,
    secret: false,
    env: ["SHELF_MAX_UPLOAD_BYTES"],
    operator: { option: "maxUploadBytes", kind: "bytes", envExample: "500MB" },
  },
  {
    key: "uploads.maxUnzippedBytes",
    schema: positiveInt,
    default: 2 * 1024 ** 3,
    description: "Most uncompressed bytes an uploaded Storybook zip may expand to (default 2 GiB).",
    example: 4 * 1024 ** 3,
    secret: false,
    env: ["SHELF_MAX_UNZIPPED_BYTES"],
    operator: { option: "maxUnzippedBytes", kind: "bytes", envExample: "4GiB" },
  },
  {
    key: "uploads.maxZipEntries",
    schema: positiveInt,
    default: 50_000,
    description: "Most entries an uploaded Storybook zip may hold (default 50000).",
    example: 100_000,
    secret: false,
    env: ["SHELF_MAX_ZIP_ENTRIES"],
    operator: { option: "maxZipEntries", kind: "count", envExample: "100000" },
  },
] as const satisfies readonly ServerSetting[];

const SERVING_SETTINGS = [
  {
    key: "builds.supersedeOnCreate",
    schema: z.boolean(),
    default: false,
    description:
      "`true` cancels the older in-flight builds a new build supersedes, for projects with that on (default `false`).",
    example: true,
    secret: false,
    env: ["SHELF_SUPERSEDE_ON_CREATE"],
    operator: { option: "supersedeOnCreate", kind: "boolean", envExample: "true" },
  },
  {
    key: "capture.assetCacheSeconds",
    schema: nonNegativeInt.max(MAX_ASSET_CACHE_SECONDS),
    default: 0,
    description:
      "Browser-private freshness of signed capture assets, in seconds. `0` (default) sends `no-store`.",
    example: 60,
    secret: false,
    env: ["SHELF_CAPTURE_ASSET_CACHE_SECONDS"],
    operator: { option: "captureAssets.cacheMaxAgeSeconds", kind: "seconds", envExample: "60" },
  },
  {
    key: "capture.viewports",
    schema: viewports,
    description: "Default viewports, each a name with a width and height (`name:WIDTHxHEIGHT`).",
    example: [
      { name: "desktop", width: 1280, height: 800 },
      { name: "mobile", width: 375, height: 667 },
    ],
    secret: false,
    env: ["SHELF_DEFAULT_VIEWPORTS"],
    operator: {
      option: "viewports",
      kind: "viewports",
      envExample: "desktop:1280x800,mobile:375x667",
    },
  },
  {
    key: "serverTiming",
    schema: z.boolean(),
    default: false,
    description:
      "`true` sends a `Server-Timing` header (total, database and storage time) on every response (default `false`).",
    example: true,
    secret: false,
    env: ["SHELF_SERVER_TIMING"],
    operator: { option: "serverTiming", kind: "boolean", envExample: "true" },
  },
  {
    key: "updateCheck.enabled",
    schema: z.boolean(),
    default: true,
    description:
      "`false` turns off the daily lookup of the latest published release that the admin Server tab shows; set it on an air-gapped install. The request carries no instance id and no origin (default `true`).",
    example: false,
    secret: false,
    env: ["SHELF_UPDATE_CHECK"],
    operator: { option: "updateCheck", kind: "boolean", envExample: "false" },
  },
] as const satisfies readonly ServerSetting[];

const AI_SETTINGS = [
  {
    key: "ai.model",
    schema: modelId,
    default: "claude-haiku-5-5",
    description:
      "The Anthropic model for AI insights (default `claude-haiku-5-5`). AI is on only when `ANTHROPIC_API_KEY` is set; the key itself is never read here.",
    example: "claude-haiku-5-5",
    secret: false,
    env: ["SHELF_AI_MODEL"],
    operator: { option: "model", section: "ai", kind: "model-id", envExample: "claude-haiku-5-5" },
  },
  {
    key: "ai.dailyTokens",
    schema: positiveInt,
    default: 100_000,
    description: "Tokens AI insights may spend a day, across all projects (default 100000).",
    example: 100_000,
    secret: false,
    env: ["SHELF_AI_DAILY_TOKENS"],
    operator: { option: "dailyTokens", section: "ai", kind: "count", envExample: "100000" },
  },
  {
    key: "ai.callsPerProjectPerHour",
    schema: positiveInt,
    default: 5,
    description: "AI calls one project may make in an hour (default 5).",
    example: 5,
    secret: false,
    env: ["SHELF_AI_CALLS_PER_PROJECT_PER_HOUR"],
    operator: { option: "callsPerProjectPerHour", section: "ai", kind: "count", envExample: "5" },
  },
] as const satisfies readonly ServerSetting[];

/** Every operator limit, in the docs' order. */
export const OPERATOR_ROWS = [
  ...RETENTION_SETTINGS,
  ...UPLOAD_SETTINGS,
  ...SERVING_SETTINGS,
  ...AI_SETTINGS,
] as const;
