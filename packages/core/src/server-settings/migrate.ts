/**
 * `storyshelf-server config migrate` (ADR 0056, decision 7): the server config file the current
 * environment stands for, and the secret variables that stay. Secrets are listed by name only, and a
 * value no key accepts is reported by its variable's name, never echoed.
 */
import { isServerConfigError } from "./file-errors.ts";
import { envIsSet, listKeyOf } from "./file-sources.ts";
import { validateServerConfig } from "./file-validate.ts";
import { fileValueFromEnv } from "./migrate-values.ts";
import { FILE_SETTINGS, SERVER_SETTINGS, serverSetting } from "./registry.ts";
import type { ServerSetting } from "./types.ts";

/** An environment the migration reads; an empty value counts as unset. */
type MigrateEnv = Readonly<Record<string, string | undefined>>;

/** What the environment stands for. */
export interface ServerConfigMigration {
  /** The config file, validated as the loader would. */
  readonly file: Record<string, unknown>;
  /** The secret variables that are set and stay in the environment (names only). */
  readonly secrets: readonly string[];
  /** The variables the file replaces, to unset once it is in place. */
  readonly moved: readonly string[];
  /** Variables whose value no key accepts, each naming the variable and its key, never the value. */
  readonly problems: readonly string[];
}

/** The `kind` a storage variable implies (`SHELF_S3_BUCKET` means S3). */
const STORAGE_KIND: Readonly<Record<string, string>> = {
  SHELF_S3_BUCKET: "s3",
  SHELF_GCS_BUCKET: "gcs",
  SHELF_AZURE_ACCOUNT: "azure",
  SHELF_AZURE_CONTAINER: "azure",
  SHELF_AZURE_CONNECTION_STRING: "azure",
};

/** Set `value` at the dot path `key` of `target`, making the objects on the way. */
function setAt(target: Record<string, unknown>, key: string, value: unknown): void {
  const path = key.split(".");
  const last = path.pop() ?? key;
  let node = target;
  for (const segment of path) {
    node[segment] ??= {};
    node = node[segment] as Record<string, unknown>;
  }
  node[last] = value;
}

/** The pieces collected while reading the variables. */
interface Collected {
  file: Record<string, unknown>;
  remote: Record<string, unknown> | undefined;
  storageKinds: Set<string>;
  moved: string[];
  problems: string[];
}

/** Put one variable's value at its key (or in the one remote browser entry). */
function collect(into: Collected, setting: ServerSetting, name: string, raw: string): void {
  into.moved.push(name);
  const value = fileValueFromEnv(setting, raw);
  if (value === undefined) {
    into.problems.push(`${name}: its value is not valid for ${setting.key}; set the key by hand`);
    return;
  }
  const listKey = listKeyOf(setting.key);
  if (listKey === undefined) setAt(into.file, setting.key, value);
  else into.remote = { ...into.remote, [listKey.field]: value };
}

/** The RDS IAM login's keys: any one of them set means `database.kind` `postgres-rds-iam`. */
const IAM_KEYS = [
  "database.host",
  "database.user",
  "database.name",
  "database.region",
  "database.port",
] as const;

/** `storage.kind` from the storage variables that are set; more than one backend is a problem. */
function addStorageKind(into: Collected, env: MigrateEnv): void {
  const kinds = new Set(
    Object.entries(STORAGE_KIND)
      .filter(([name]) => envIsSet(env, name))
      .map(([, kind]) => kind),
  );
  const [kind, ...others] = kinds;
  if (kind !== undefined) setAt(into.file, "storage.kind", kind);
  if (others.length > 0) {
    into.problems.push("more than one storage backend is set; keep one storage.kind");
  }
}

/** The `kind`s the variables imply: the storage's, the database's and the remote browser's. */
function addKinds(into: Collected, env: MigrateEnv): void {
  addStorageKind(into, env);
  if (IAM_KEYS.some((key) => serverSetting(key).env.some((name) => envIsSet(env, name)))) {
    setAt(into.file, "database.kind", "postgres-rds-iam");
  }
  const endpoint = serverSetting("remoteBrowsers[].endpoint").env[0];
  if (into.remote !== undefined || envIsSet(env, endpoint)) {
    into.file["remoteBrowsers"] = [{ kind: "remote", ...into.remote }];
  }
}

/** The final check: the loader's own validation, its problems reported as lines. */
function validated(into: Collected): string[] {
  try {
    validateServerConfig(into.file, "config migrate");
    return [];
  } catch (error) {
    if (!isServerConfigError(error)) throw error;
    return [...error.problems];
  }
}

/** Read every moved variable of `env` into the config file it stands for. */
export function migrateEnvironment(env: MigrateEnv): ServerConfigMigration {
  const into: Collected = {
    file: {},
    remote: undefined,
    storageKinds: new Set(),
    moved: [],
    problems: [],
  };
  for (const setting of FILE_SETTINGS) {
    for (const name of setting.env) {
      const raw = env[name];
      if (raw !== undefined && raw !== "") collect(into, setting, name, raw);
    }
  }
  addKinds(into, env);
  const secrets = (SERVER_SETTINGS as readonly ServerSetting[])
    .filter((setting) => setting.secret)
    .flatMap((setting) =>
      setting.env.filter((name) => envIsSet(env, name, setting.envFile === true)),
    );
  return {
    file: into.file,
    secrets,
    moved: into.moved,
    problems: [...into.problems, ...validated(into)],
  };
}
