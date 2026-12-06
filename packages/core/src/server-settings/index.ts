/**
 * The server settings registry (ADR 0056), re-exported through `@storyshelf/core/config`. It lives in
 * core, beside `ShelfConfig` and its zod schemas, because the file loader (task 2) validates against
 * those schemas and both the image and `storyshelf-server` read it; `@storyshelf/common` must stay
 * free of zod.
 */
export {
  envNameOf,
  FILE_SETTINGS,
  REGISTRY_ENV_NAMES,
  SERVER_SECRETS,
  SERVER_SETTINGS,
  serverSetting,
  type ServerSettingKey,
} from "./registry.ts";
export { SETTING_KINDS, type PluggablePart } from "./kinds.ts";
export { NON_CONFIG_NAMES } from "./non-config.ts";
export {
  SERVER_CONFIG_SCHEMA_PATH,
  serverConfigJsonSchema,
  type JsonSchema,
} from "./json-schema.ts";
export {
  SERVER_CONFIG_REFERENCE_PATH,
  serverConfigReference,
  settingGroupOf,
} from "./reference.ts";
export type {
  NonConfigName,
  NonConfigReason,
  OperatorBinding,
  OperatorSection,
  OperatorSettingKind,
  ServerSetting,
  SettingKind,
} from "./types.ts";
export {
  IMAGE_CONFIG_PATH,
  loadServerConfig,
  SERVER_CONFIG_FILE_NAME,
  SERVER_CONFIG_JSON_ENV,
  SERVER_CONFIG_PATH_ENV,
  type LoadedServerConfig,
  type ServerConfigLookup,
  type ServerConfigOrigin,
} from "./loader.ts";
export { isServerConfigError, ServerConfigError } from "./file-errors.ts";
export { parseServerConfigText } from "./file-parse.ts";
export { validateServerConfig, type ServerConfigFile } from "./file-validate.ts";
export { envConflicts, fileValue, type ConfigEnv } from "./file-sources.ts";
export { migrateEnvironment, type ServerConfigMigration } from "./migrate.ts";
export {
  displayValue,
  effectiveSettings,
  type EffectiveSetting,
  type SettingSource,
} from "./effective.ts";
