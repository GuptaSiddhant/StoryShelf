/** Moved to `@storyshelf/common/settings` (#1334); re-exported so core's subpaths keep their names. */
export {
  ALLOW_OLD_NAMES_ENV,
  OLD_NAMES_ALLOWED_MESSAGE,
  oldNamesAllowedFields,
  readS3Bucket,
  readSetting,
  refuseRemovedSettings,
  refuseRenamedSettings,
  removedSettingsIn,
  RemovedSettingError,
  renamedSettingsIn,
  RenamedSettingError,
  type SettingRemoval,
  type SettingRename,
  type SettingsEnv,
} from "@storyshelf/common/settings";
