/** StoryShelf's own environment variables (#1308): `readSetting` reads a `SHELF_*` name. */
import type { SettingName } from "./names.ts";

/** The process environment, or a test's. */
export type SettingsEnv = Readonly<Record<string, string | undefined>>;

/** The value of `name`, a `SHELF_*` setting. */
export function readSetting(env: SettingsEnv, name: SettingName): string | undefined {
  return env[name];
}

/**
 * The S3 bucket: `SHELF_S3_BUCKET`, else `BUCKET_NAME`, the name Fly's Tigris attachment
 * (`fly storage create`) injects beside `AWS_ENDPOINT_URL_S3` and the AWS keys. An empty value counts
 * as unset, so `SHELF_S3_BUCKET` always wins when it holds a bucket.
 */
export function readS3Bucket(env: SettingsEnv): string | undefined {
  const own = readSetting(env, "SHELF_S3_BUCKET");
  if (own !== undefined && own !== "") {
    return own;
  }
  const platform = env["BUCKET_NAME"];
  return platform === undefined || platform === "" ? undefined : platform;
}
