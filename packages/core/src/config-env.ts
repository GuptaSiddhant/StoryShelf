/**
 * The operator's tunable limits as `SHELF_*` settings (#1529): a view of the server settings registry
 * (ADR 0056), and the pure parsers that turn a variable into the value of its `ShelfConfig` option. `config.ts` validates
 * the result with the option's own zod schema and merges it under code options
 * (`resolveOperatorConfig`). A message names the setting and never echoes the value.
 */
import type { ShelfViewport } from "./config.ts";
import { readSetting, type SettingName, type SettingsEnv } from "./env-settings/index.ts";
import { OPERATOR_ROWS } from "./server-settings/operator.ts";
import type { OperatorSection, OperatorSettingKind } from "./server-settings/types.ts";

export type { OperatorSection, OperatorSettingKind } from "./server-settings/types.ts";

/** One operator setting: its name, the option it feeds and the text the docs show. */
export interface OperatorSetting {
  readonly name: SettingName;
  /** The option, as a path (`captureAssets.cacheMaxAgeSeconds`), in the `section`'s options. */
  readonly option: string;
  /** Default `config`: the `ShelfConfig`. `ai` fills {@link AiSettings}, which the image builds its `Ai` from. */
  readonly section?: OperatorSection;
  readonly kind: OperatorSettingKind;
  readonly description: string;
  /** The environment value the docs show. */
  readonly example: string;
  /** The setting's key path in the config file (ADR 0056). */
  readonly key: string;
}

/** One registry row as the operator setting it has always been. */
function operatorView(row: (typeof OPERATOR_ROWS)[number]): OperatorSetting {
  const setting: OperatorSetting = {
    name: row.env[0],
    option: row.operator.option,
    kind: row.operator.kind,
    description: row.description,
    example: row.operator.envExample,
    key: row.key,
  };
  return "section" in row.operator ? { ...setting, section: row.operator.section } : setting;
}

/**
 * Every operator setting, in the order the docs list them: the view of the registry rows that carry
 * an `operator` binding (`server-settings/operator.ts`).
 */
export const OPERATOR_SETTINGS: readonly OperatorSetting[] = OPERATOR_ROWS.map((row) =>
  operatorView(row),
);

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
