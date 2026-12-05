/**
 * The stock image's guard for the settings that moved to `storyshelf.server.jsonc` (ADR 0056,
 * decision 7): unlike the renames (`read.ts`), these refuse boot with no escape hatch. Errors name
 * variables and key paths only, never a value.
 */
import { ALLOW_OLD_NAMES_ENV, type SettingsEnv } from "./read.ts";
import { REMOVED_SETTINGS, type RemovedSetting } from "./renames.ts";

/** A removed variable that is set, and the config file key it moved to. */
export interface SettingRemoval {
  name: RemovedSetting;
  key: string;
}

/** Every name of {@link REMOVED_SETTINGS} set to a non-empty value in `env`, with its key path. */
export function removedSettingsIn(env: SettingsEnv): SettingRemoval[] {
  return (Object.keys(REMOVED_SETTINGS) as RemovedSetting[])
    .filter((name) => {
      const value = env[name];
      return value !== undefined && value !== "";
    })
    .map((name) => ({ name, key: REMOVED_SETTINGS[name] }));
}

/** Refused boot: settings that moved to `storyshelf.server.jsonc` are set. Names and keys only. */
export class RemovedSettingError extends Error {
  override readonly name = "RemovedSettingError";
  readonly removals: readonly SettingRemoval[];

  constructor(removals: readonly SettingRemoval[]) {
    const lines = removals.map((removal) => `  ${removal.name} -> ${removal.key}`);
    super(
      `These settings moved to the server config file (storyshelf.server.jsonc) and are no longer read from the environment. Set each at its key in the file, unset the variable, then start again:\n${lines.join("\n")}\n\`storyshelf-server config migrate\` prints the file from the current environment. ${ALLOW_OLD_NAMES_ENV} does not apply to these names.`,
    );
    this.removals = removals;
  }
}

/**
 * The stock image's boot guard (ADR 0056, decision 7): throws {@link RemovedSettingError} while any
 * name of {@link REMOVED_SETTINGS} is set. Unlike {@link refuseRenamedSettings} there is no escape
 * hatch: `SHELF_ALLOW_OLD_NAMES=1` is ignored, so a moved setting never falls back to its default.
 */
export function refuseRemovedSettings(env: SettingsEnv): void {
  const removals = removedSettingsIn(env);
  if (removals.length > 0) {
    throw new RemovedSettingError(removals);
  }
}
