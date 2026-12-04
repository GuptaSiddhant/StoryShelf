/**
 * The operator's tunable limits as `SHELF_*` settings (#1529): the registry of each setting, and the
 * pure parsers that turn a variable into the value of its `ShelfConfig` option. `config.ts` validates
 * the result with the option's own zod schema and merges it under code options
 * (`resolveOperatorConfig`). A message names the setting and never echoes the value.
 */
import type { ShelfViewport } from "./config.ts";
import { readSetting, type SettingName, type SettingsEnv } from "./env-settings/index.ts";

/** How a variable's text becomes the option's value. */
export type OperatorSettingKind =
  | "days"
  | "days-or-off"
  | "bytes"
  | "count"
  | "seconds"
  | "boolean"
  | "viewports"
  | "model-id";

/** Which options bag a setting fills: `ShelfConfig` (the default) or the AI settings (#1548). */
export type OperatorSection = "config" | "ai";

/** One operator setting: its name, the option it feeds and the text the docs show. */
export interface OperatorSetting {
  readonly name: SettingName;
  /** The option, as a path (`captureAssets.cacheMaxAgeSeconds`), in the `section`'s options. */
  readonly option: string;
  /** Default `config`: the `ShelfConfig`. `ai` fills {@link AiSettings}, which the image builds its `Ai` from. */
  readonly section?: OperatorSection;
  readonly kind: OperatorSettingKind;
  readonly description: string;
  readonly example: string;
}

/** Every operator setting, in the order the docs list them. */
export const OPERATOR_SETTINGS: readonly OperatorSetting[] = [
  {
    name: "SHELF_PURGE_TTL_DAYS",
    option: "purgeTtlDays",
    kind: "days",
    description:
      "Days after which the daily sweep purges finished builds. Unset leaves the build purge off.",
    example: "30",
  },
  {
    name: "SHELF_BRANCH_TTL_DAYS",
    option: "branchTtlDays",
    kind: "days-or-off",
    description:
      "Days a branch's baselines are kept after its last build (default 30). `off` keeps them.",
    example: "14",
  },
  {
    name: "SHELF_INSIGHTS_TTL_DAYS",
    option: "insightsTtlDays",
    kind: "days-or-off",
    description: "Days insight rows are kept (default 180). `off` keeps them.",
    example: "90",
  },
  {
    name: "SHELF_AI_USAGE_TTL_DAYS",
    option: "aiUsageTtlDays",
    kind: "days-or-off",
    description: "Days AI usage rows are kept (default 400). `off` keeps them.",
    example: "400",
  },
  {
    name: "SHELF_EXPIRED_AUTH_TTL_DAYS",
    option: "expiredAuthTtlDays",
    kind: "days-or-off",
    description:
      "Days after expiry that session and verification rows are deleted (default 7). `off` keeps them.",
    example: "7",
  },
  {
    name: "SHELF_MAX_UPLOAD_BYTES",
    option: "maxUploadBytes",
    kind: "bytes",
    description: "Largest upload the server accepts, in bytes or with a unit.",
    example: "500MB",
  },
  {
    name: "SHELF_MAX_UNZIPPED_BYTES",
    option: "maxUnzippedBytes",
    kind: "bytes",
    description:
      "Most uncompressed bytes an uploaded Storybook zip may expand to (default 2 GiB), in bytes or with a unit.",
    example: "4GiB",
  },
  {
    name: "SHELF_MAX_ZIP_ENTRIES",
    option: "maxZipEntries",
    kind: "count",
    description: "Most entries an uploaded Storybook zip may hold (default 50000).",
    example: "100000",
  },
  {
    name: "SHELF_SUPERSEDE_ON_CREATE",
    option: "supersedeOnCreate",
    kind: "boolean",
    description:
      "`true` cancels the older in-flight builds a new build supersedes, for projects with that on (default `false`).",
    example: "true",
  },
  {
    name: "SHELF_CAPTURE_ASSET_CACHE_SECONDS",
    option: "captureAssets.cacheMaxAgeSeconds",
    kind: "seconds",
    description:
      "Browser-private freshness of signed capture assets, in seconds. `0` (default) sends `no-store`.",
    example: "60",
  },
  {
    name: "SHELF_DEFAULT_VIEWPORTS",
    option: "viewports",
    kind: "viewports",
    description: "Default viewports as `name:WIDTHxHEIGHT`, comma-separated.",
    example: "desktop:1280x800,mobile:375x667",
  },
  {
    name: "SHELF_SERVER_TIMING",
    option: "serverTiming",
    kind: "boolean",
    description:
      "`true` sends a `Server-Timing` header (total, database and storage time) on every response (default `false`).",
    example: "true",
  },
  {
    name: "SHELF_AI_MODEL",
    option: "model",
    section: "ai",
    kind: "model-id",
    description:
      "The Anthropic model for AI insights (default `claude-haiku-5-5`). AI is on only when `ANTHROPIC_API_KEY` is set; the key itself is never read here.",
    example: "claude-haiku-5-5",
  },
  {
    name: "SHELF_AI_DAILY_TOKENS",
    option: "dailyTokens",
    section: "ai",
    kind: "count",
    description: "Tokens AI insights may spend a day, across all projects (default 100000).",
    example: "100000",
  },
  {
    name: "SHELF_AI_CALLS_PER_PROJECT_PER_HOUR",
    option: "callsPerProjectPerHour",
    section: "ai",
    kind: "count",
    description: "AI calls one project may make in an hour (default 5).",
    example: "5",
  },
];

/** Binary units are exact powers of 1024, decimal ones powers of 1000. */
const BYTE_UNITS: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1000,
  mb: 1000 ** 2,
  gb: 1000 ** 3,
  tb: 1000 ** 4,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
};

const BYTES_PATTERN = /^(?<amount>\d+(?:\.\d+)?)\s*(?<unit>[a-z]*)$/iu;
const WHOLE_NUMBER = /^[1-9]\d*$/u;
const NON_NEGATIVE = /^(?:0|[1-9]\d*)$/u;
const MODEL_ID = /^[\w.:/-]{1,100}$/u;
const VIEWPORT_PATTERN = /^(?<name>[^:,\s][^:,]*):(?<width>[1-9]\d*)x(?<height>[1-9]\d*)$/u;

/** A setting's value is refused. The message names the setting and says what is accepted, never the value. */
function refuse(name: string, accepts: string): never {
  throw new TypeError(`${name} must be ${accepts}`);
}

function parseWhole(name: string, raw: string, pattern: RegExp, accepts: string): number {
  if (!pattern.test(raw)) {
    refuse(name, accepts);
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : refuse(name, accepts);
}

/** `500MB`, `2GiB`, `1.5 GB` or a plain byte count. Decimal units (KB, MB) are 1000-based, `KiB`/`MiB` 1024-based. */
export function parseByteSize(name: string, raw: string): number {
  const accepts = "a positive size in bytes, or with a unit such as 500MB or 2GiB";
  const match = BYTES_PATTERN.exec(raw);
  const unitText = match?.groups?.["unit"] ?? "";
  const unit = BYTE_UNITS[unitText === "" ? "b" : unitText.toLowerCase()];
  if (match?.groups === undefined || unit === undefined) {
    return refuse(name, accepts);
  }
  const bytes = Math.round(Number(match.groups["amount"]) * unit);
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : refuse(name, accepts);
}

/** `desktop:1280x800,mobile:375x667`: names are unique, sizes whole and positive. */
export function parseViewports(name: string, raw: string): ShelfViewport[] {
  const accepts = "name:WIDTHxHEIGHT entries, comma-separated, with unique names";
  const viewports = raw.split(",").map((part) => {
    const groups = VIEWPORT_PATTERN.exec(part.trim())?.groups;
    if (groups === undefined) {
      return refuse(name, accepts);
    }
    return {
      name: (groups["name"] ?? "").trim(),
      width: Number(groups["width"]),
      height: Number(groups["height"]),
    };
  });
  if (new Set(viewports.map((viewport) => viewport.name)).size !== viewports.length) {
    refuse(name, accepts);
  }
  return viewports;
}

const PARSERS: Readonly<Record<OperatorSettingKind, (name: string, raw: string) => unknown>> = {
  days: (name, raw) => parseWhole(name, raw, WHOLE_NUMBER, "a positive whole number of days"),
  "days-or-off": (name, raw) =>
    raw.toLowerCase() === "off"
      ? null
      : parseWhole(name, raw, WHOLE_NUMBER, "a positive whole number of days, or off"),
  bytes: parseByteSize,
  count: (name, raw) => parseWhole(name, raw, WHOLE_NUMBER, "a positive whole number"),
  seconds: (name, raw) =>
    parseWhole(name, raw, NON_NEGATIVE, "a whole number of seconds, 0 or more"),
  boolean: (name, raw) =>
    raw === "true" || raw === "false" ? raw === "true" : refuse(name, "true or false"),
  viewports: parseViewports,
  "model-id": (name, raw) =>
    MODEL_ID.test(raw) ? raw : refuse(name, "a model id such as claude-haiku-5-5"),
};

/** The value of `setting` from its text (trimmed, non-empty). Throws a {@link TypeError} naming the setting. */
export function parseOperatorSetting(setting: OperatorSetting, raw: string): unknown {
  return PARSERS[setting.kind](setting.name, raw);
}

/**
 * Set `value` at `path` (`a.b`) in `target`. With `copy`, a parent object is copied first, so the
 * caller's options are never mutated.
 */
export function setOption(
  target: Record<string, unknown>,
  path: string,
  value: unknown,
  copy = false,
): void {
  const [head = "", ...rest] = path.split(".");
  if (rest.length === 0) {
    target[head] = value;
    return;
  }
  const existing = target[head] as Record<string, unknown> | undefined;
  const child = copy ? { ...existing } : (existing ?? {});
  target[head] = child;
  setOption(child, rest.join("."), value, copy);
}

/** The value at `path` in `source`, or undefined. */
export function optionAt(source: object | undefined, path: string): unknown {
  let value: unknown = source;
  for (const key of path.split(".")) {
    value = (value as Record<string, unknown> | undefined)?.[key];
  }
  return value;
}

/** The operator settings of `section` in `env`, parsed. An unset or empty variable is absent. */
export function parsedOperatorSettings(
  env: SettingsEnv,
  section: OperatorSection = "config",
): Map<OperatorSetting, unknown> {
  const parsed = new Map<OperatorSetting, unknown>();
  for (const setting of OPERATOR_SETTINGS) {
    if ((setting.section ?? "config") !== section) {
      continue;
    }
    const raw = readSetting(env, setting.name)?.trim() ?? "";
    if (raw !== "") {
      parsed.set(setting, parseOperatorSetting(setting, raw));
    }
  }
  return parsed;
}
