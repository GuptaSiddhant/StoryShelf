/**
 * The server settings registry (ADR 0056): every setting the image and `storyshelf-server` read, in
 * one list. The operator limits view (`OPERATOR_SETTINGS`), the config file's JSON Schema and the
 * closed list of secrets are all derived from it.
 */
import { DATABASE_ROWS, STORAGE_ROWS } from "./adapters.ts";
import { AUTH_ROWS, BRANDING_ROWS } from "./auth.ts";
import { CAPTURE_ROWS, REMOTE_BROWSER_ROWS } from "./capture.ts";
import { EMAIL_ROWS, GIT_ROWS, PUSH_AND_DESIGN_ROWS } from "./integrations.ts";
import { OPERATOR_ROWS } from "./operator.ts";
import { SERVER_ROWS, SERVER_SECRET_ROWS } from "./server.ts";
import type { ServerSetting } from "./types.ts";

/** Every server setting, grouped as the docs list them. */
export const SERVER_SETTINGS = [
  ...SERVER_ROWS,
  ...SERVER_SECRET_ROWS,
  ...DATABASE_ROWS,
  ...STORAGE_ROWS,
  ...AUTH_ROWS,
  ...BRANDING_ROWS,
  ...CAPTURE_ROWS,
  ...REMOTE_BROWSER_ROWS,
  ...OPERATOR_ROWS,
  ...EMAIL_ROWS,
  ...PUSH_AND_DESIGN_ROWS,
  ...GIT_ROWS,
] as const satisfies readonly ServerSetting[];

/** A setting's key path in the config file. */
export type ServerSettingKey = (typeof SERVER_SETTINGS)[number]["key"];

/** The settings that carry a given key. */
type SettingOf<K extends ServerSettingKey> = Extract<(typeof SERVER_SETTINGS)[number], { key: K }>;

const BY_KEY: ReadonlyMap<string, ServerSetting> = new Map(
  SERVER_SETTINGS.map((setting) => [setting.key, setting]),
);

/** The registry row of `key`. */
export function serverSetting<K extends ServerSettingKey>(key: K): SettingOf<K> {
  return BY_KEY.get(key) as SettingOf<K>;
}

/** The environment name that sets `key` today: its first, for a key with several. */
export function envNameOf<K extends ServerSettingKey>(key: K): SettingOf<K>["env"][0] {
  const [name] = serverSetting(key).env;
  if (name === undefined) {
    throw new TypeError(`${key} has no environment name`);
  }
  return name as SettingOf<K>["env"][0];
}

/**
 * The secrets' environment names (ADR 0056, decision 2): the closed list of values that stay in the
 * environment, never in the config file. Derived from the rows marked `secret`.
 */
export const SERVER_SECRETS: readonly string[] = SERVER_SETTINGS.filter(
  (setting) => setting.secret,
).flatMap((setting) => setting.env);

/** The settings the config file may hold: every row that is not a secret. */
export const FILE_SETTINGS: readonly ServerSetting[] = SERVER_SETTINGS.filter(
  (setting) => !setting.secret,
);

/** Every environment name the registry knows, secrets included. */
export const REGISTRY_ENV_NAMES: ReadonlySet<string> = new Set(
  SERVER_SETTINGS.flatMap((setting) => setting.env),
);
