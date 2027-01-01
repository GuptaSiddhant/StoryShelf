/** Moved to `@storyshelf/common/settings` (#1334); re-exported so core's subpaths keep their names. */
export {
  readS3Bucket,
  readSetting,
  refuseRemovedSettings,
  removedSettingsIn,
  RemovedSettingError,
  type SettingRemoval,
  type SettingsEnv,
} from "@storyshelf/common/settings";
