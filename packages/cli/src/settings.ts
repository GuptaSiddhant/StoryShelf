/**
 * The CLI's reader of StoryShelf's environment variables (#1308). The CLI ships without
 * `@storyshelf/common` (it would add `@opentelemetry/api`, about 2 MB, to a client-only install), so
 * it names the settings it reads here.
 */

/** A setting the CLI reads. */
export type CliSetting =
  | "SHELF_URL"
  | "SHELF_TOKEN"
  | "SHELF_SLUG"
  | "SHELF_ADMIN_TOKEN"
  | "SHELF_FULL"
  | "SHELF_ZIP"
  | "SHELF_SKIP_UNCHANGED";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The value of `name`. An empty value is unset: a CI secret that does not exist expands to an empty
 * variable, and must not hide the config file.
 */
export function readSetting(env: Env, name: CliSetting): string | undefined {
  const value = env[name];
  return value === "" ? undefined : value;
}
