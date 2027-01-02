/** StoryShelf's own environment variables: the names, the reader and the boot guard (#1308). */
export {
  REMOVED_SETTINGS,
  UNPREFIXED_ALLOWED,
  type RemovedSetting,
  type SettingName,
} from "./names.ts";
export {
  readS3Bucket,
  readSetting,
  refuseRemovedSettings,
  removedSettingsIn,
  RemovedSettingError,
  type SettingRemoval,
  type SettingsEnv,
} from "./read.ts";
