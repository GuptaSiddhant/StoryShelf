/**
 * Where each setting comes from, while the environment names still exist (ADR 0056, tasks 1–2): the
 * config file, the environment, or the default. A key in the file and its variable in the
 * environment is a conflict that refuses boot, so neither one silently wins.
 */
import type { ServerConfigFile } from "./file-validate.ts";
import { SERVER_SETTINGS } from "./registry.ts";
import type { ServerSetting } from "./types.ts";

/** An environment the loader reads; an empty value counts as unset. */
export type ConfigEnv = Readonly<Record<string, string | undefined>>;

const LIST_KEY = /^(?<list>\w+)\[\]\.(?<field>\w+)$/u;

function isSet(value: string | undefined): boolean {
  return value !== undefined && value !== "";
}

/** Whether `name` (or its `<NAME>_FILE` variant, for a setting that has one) is set in `env`. */
export function envIsSet(env: ConfigEnv, name: string, withFile = false): boolean {
  return isSet(env[name]) || (withFile && isSet(env[`${name}_FILE`]));
}

/** The environment names of `setting` that are set in `env`. */
export function setEnvNames(env: ConfigEnv, setting: ServerSetting): string[] {
  return setting.env.filter((name) => envIsSet(env, name, setting.envFile === true));
}

/** The value at a plain key path (`capture.concurrency`) of the file, or undefined. */
export function fileValue(file: ServerConfigFile, key: string): unknown {
  let node: unknown = file;
  for (const segment of key.split(".")) {
    if (typeof node !== "object" || node === null || Array.isArray(node)) return undefined;
    node = Object.hasOwn(node, segment) ? (node as Record<string, unknown>)[segment] : undefined;
  }
  return node;
}

/** A list row's list and field (`remoteBrowsers[].name` ⇒ `remoteBrowsers`, `name`), or undefined. */
export function listKeyOf(key: string): { list: string; field: string } | undefined {
  const groups = LIST_KEY.exec(key)?.groups;
  const list = groups?.["list"];
  const field = groups?.["field"];
  return list === undefined || field === undefined ? undefined : { list, field };
}

/** The file's items of a list (`remoteBrowsers`), or undefined when the file has none. */
export function fileList(
  file: ServerConfigFile,
  list: string,
): readonly Record<string, unknown>[] | undefined {
  const value = fileValue(file, list);
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : undefined;
}

/** Whether the file sets `setting`: its key, or for a list row, the list itself. */
function fileSets(file: ServerConfigFile, setting: ServerSetting): string | undefined {
  const listKey = listKeyOf(setting.key);
  if (listKey === undefined)
    return fileValue(file, setting.key) === undefined ? undefined : setting.key;
  return fileList(file, listKey.list) === undefined ? undefined : listKey.list;
}

/**
 * The conflicts between `file` and `env`: a setting the file sets whose variable is set too. A
 * secret is never in a valid file, so only the file's settings can conflict. One line each, naming
 * the key path and the variables, never a value.
 */
export function envConflicts(file: ServerConfigFile, env: ConfigEnv): string[] {
  const lines = new Map<string, string[]>();
  for (const setting of SERVER_SETTINGS) {
    const key = setting.secret ? undefined : fileSets(file, setting);
    const names = key === undefined ? [] : setEnvNames(env, setting);
    if (key !== undefined && names.length > 0)
      lines.set(key, [...(lines.get(key) ?? []), ...names]);
  }
  return [...lines].map(
    ([key, names]) =>
      `${key}: set in the config file and by ${names.join(", ")}; each setting has one home, so remove one of them`,
  );
}
