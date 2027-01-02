/** StoryShelf's own environment variables: the names, the reader and the boot guard (#1308). */
export {
  REMOVED_SETTINGS,
  UNPREFIXED_ALLOWED,
  type RemovedSetting,
  type SettingName,
} from "./names.ts";
export { readS3Bucket, readSetting, type SettingsEnv } from "./read.ts";
export {
  refuseRemovedSettings,
  RemovedSettingError,
  removedSettingsIn,
  type SettingRemoval,
} from "./removed.ts";
