/** StoryShelf's own environment variables: the renamed table, the reader and the boot guard (#1308). */
export {
  REMOVED_SETTINGS,
  RENAMED_SETTINGS,
  UNPREFIXED_ALLOWED,
  type RemovedSetting,
  type RenamedSetting,
  type SettingName,
} from "./renames.ts";
export {
  ALLOW_OLD_NAMES_ENV,
  OLD_NAMES_ALLOWED_MESSAGE,
  oldNamesAllowedFields,
  readS3Bucket,
  readSetting,
  refuseRenamedSettings,
  renamedSettingsIn,
  RenamedSettingError,
  type SettingRename,
  type SettingsEnv,
} from "./read.ts";
export {
  refuseRemovedSettings,
  RemovedSettingError,
  removedSettingsIn,
  type SettingRemoval,
} from "./removed.ts";
