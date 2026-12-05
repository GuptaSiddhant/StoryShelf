/**
 * The effective configuration (ADR 0056, decision 4) that `storyshelf-server config print` shows and
 * #1530's admin tab will render: every setting, its source and a display form that is safe to print.
 * A secret shows only as `set`/`unset`; any URL shows its origin only (`redactUrlForLog`); text over
 * several lines (a PEM) shows as its line count.
 */
import { redactUrlForLog } from "../utils/index.ts";
import { type ConfigEnv, fileList, fileValue, listKeyOf, setEnvNames } from "./file-sources.ts";
import type { ServerConfigFile } from "./file-validate.ts";
import { SERVER_SETTINGS } from "./registry.ts";
import type { ServerSetting } from "./types.ts";

/** Where an effective value comes from. */
export type SettingSource = "file" | "env" | "default";

/** One line of the effective configuration. */
export interface EffectiveSetting {
  /** The key path; a list item's index replaces `[]` (`remoteBrowsers[0].name`). */
  readonly key: string;
  readonly source: SettingSource;
  /** Safe to print: `set`/`unset` for a secret, the origin of a URL, `unset` for no value. */
  readonly display: string;
  readonly secret: boolean;
  /** For `env`: the variable that set it. */
  readonly envName?: string;
}

const URL_LIKE = /^[a-z][\d+.a-z-]*:\/\//iu;

function displayText(text: string): string {
  if (URL_LIKE.test(text)) return redactUrlForLog(text);
  if (text.includes("\n")) return `(${text.split("\n").length} lines)`;
  return JSON.stringify(text);
}

/** `value` in a form safe to print: every string inside it redacted as {@link displayText}. */
export function displayValue(value: unknown): string {
  if (value === undefined) return "unset";
  if (typeof value === "string") return displayText(value);
  if (Array.isArray(value)) return `[${value.map((item) => displayValue(item)).join(", ")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).map(([key, item]) => `${key}: ${displayValue(item)}`);
    return `{ ${entries.join(", ")} }`;
  }
  return JSON.stringify(value);
}

/** A setting the file does not set: from its variable, else its default. */
function fromEnvOrDefault(setting: ServerSetting, key: string, env: ConfigEnv): EffectiveSetting {
  const [name] = setEnvNames(env, setting);
  const secret = setting.secret;
  if (name !== undefined) {
    const raw = env[name] ?? "";
    const display = secret ? "set" : raw === "" ? "set (from a file)" : displayText(raw);
    return { key, source: "env", display, secret, envName: name };
  }
  const display = secret ? "unset" : displayValue(setting.default);
  return { key, source: "default", display, secret };
}

/** The lines of a list row when the file has the list: one per item, from the item or the default. */
function listLines(
  setting: ServerSetting,
  list: string,
  field: string,
  file: ServerConfigFile,
  env: ConfigEnv,
): EffectiveSetting[] {
  const items = fileList(file, list);
  if (items === undefined || setting.secret) return [fromEnvOrDefault(setting, setting.key, env)];
  return items.map((item, index) => {
    const key = `${list}[${index}].${field}`;
    return Object.hasOwn(item, field)
      ? { key, source: "file", display: displayValue(item[field]), secret: false }
      : { key, source: "default", display: displayValue(setting.default), secret: false };
  });
}

function linesOf(
  setting: ServerSetting,
  file: ServerConfigFile,
  env: ConfigEnv,
): EffectiveSetting[] {
  const listKey = listKeyOf(setting.key);
  if (listKey !== undefined) return listLines(setting, listKey.list, listKey.field, file, env);
  const value = setting.secret ? undefined : fileValue(file, setting.key);
  if (value === undefined) return [fromEnvOrDefault(setting, setting.key, env)];
  return [{ key: setting.key, source: "file", display: displayValue(value), secret: false }];
}

/**
 * Every registry setting with its source and a printable value, in registry order. A list the file
 * sets shows one line per item and field.
 */
export function effectiveSettings(file: ServerConfigFile, env: ConfigEnv): EffectiveSetting[] {
  return SERVER_SETTINGS.flatMap((setting) => linesOf(setting, file, env));
}
