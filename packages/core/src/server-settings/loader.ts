/**
 * The server config file loader (ADR 0056, decisions 3 and 4): find `storyshelf.server.jsonc`, parse
 * it, validate it against the registry and refuse a setting that is also set in the environment.
 * The only module of the registry that touches the file system, which it imports on first use so
 * `@storyshelf/core/config` stays importable where there is none (the app's Storybook). No file at all
 * is valid.
 */
import { join, resolve } from "node:path";
import { ServerConfigError } from "./file-errors.ts";
import { parseServerConfigText } from "./file-parse.ts";
import { type ConfigEnv, envConflicts } from "./file-sources.ts";
import { type ServerConfigFile, validateServerConfig } from "./file-validate.ts";

/** The variable holding the file's content, for platforms without file mounts. */
export const SERVER_CONFIG_JSON_ENV = "SHELF_SERVER_CONFIG_JSON";
/** The variable holding the file's path. */
export const SERVER_CONFIG_PATH_ENV = "SHELF_SERVER_CONFIG";
/** Where the stock image looks. */
export const IMAGE_CONFIG_PATH = "/app/config/storyshelf.server.jsonc";
/** The file's name beside a `create-storyshelf` project's `package.json`. */
export const SERVER_CONFIG_FILE_NAME = "storyshelf.server.jsonc";

/** Where the file came from, first match wins. */
export type ServerConfigOrigin = "env-json" | "env-path" | "image" | "project" | "none";

/** A loaded (or absent) config file. */
export interface LoadedServerConfig {
  readonly origin: ServerConfigOrigin;
  /** The path read, or `SHELF_SERVER_CONFIG_JSON`, or undefined with no file. */
  readonly location?: string;
  /** The validated file; empty with no file. */
  readonly file: ServerConfigFile;
}

/** Where to look besides the variables. */
export interface ServerConfigLookup {
  /** The instance project's directory (where its `package.json` is). */
  readonly projectDir: string;
  /** The image's path; a test points it elsewhere. */
  readonly imagePath?: string;
}

interface Found {
  origin: Exclude<ServerConfigOrigin, "none">;
  location: string;
  text: string;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

/** The file's text, or undefined when it does not exist; other read errors refuse by their code. */
async function readIfPresent(path: string): Promise<string | undefined> {
  const { readFile } = await import("node:fs/promises");
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return undefined;
    throw new ServerConfigError(path, [`the file cannot be read (${code ?? "unknown error"})`]);
  }
}

/** The named path (`SHELF_SERVER_CONFIG`), which must exist. */
async function namedFile(path: string): Promise<Found> {
  const location = resolve(path);
  const text = await readIfPresent(location);
  if (text === undefined) {
    throw new ServerConfigError(location, [
      `${SERVER_CONFIG_PATH_ENV} names a file that does not exist`,
    ]);
  }
  return { origin: "env-path", location, text };
}

/** The image's file, else the project's, else none. */
async function defaultFile(lookup: ServerConfigLookup): Promise<Found | undefined> {
  const image = lookup.imagePath ?? IMAGE_CONFIG_PATH;
  const imageText = await readIfPresent(image);
  if (imageText !== undefined) return { origin: "image", location: image, text: imageText };
  const project = join(resolve(lookup.projectDir), SERVER_CONFIG_FILE_NAME);
  const projectText = await readIfPresent(project);
  return projectText === undefined
    ? undefined
    : { origin: "project", location: project, text: projectText };
}

/** Find the file (ADR 0056, decision 3); setting both variables refuses. */
export async function findServerConfig(
  env: ConfigEnv,
  lookup: ServerConfigLookup,
): Promise<Found | undefined> {
  const json = nonEmpty(env[SERVER_CONFIG_JSON_ENV]);
  const path = nonEmpty(env[SERVER_CONFIG_PATH_ENV]);
  if (json !== undefined && path !== undefined) {
    throw new ServerConfigError(SERVER_CONFIG_JSON_ENV, [
      `${SERVER_CONFIG_JSON_ENV} and ${SERVER_CONFIG_PATH_ENV} are both set; set one`,
    ]);
  }
  if (json !== undefined)
    return { origin: "env-json", location: SERVER_CONFIG_JSON_ENV, text: json };
  if (path !== undefined) return await namedFile(path);
  return await defaultFile(lookup);
}

/**
 * Load the server config file: find, parse, validate, and refuse a setting the environment sets too.
 * Every refusal is a {@link ServerConfigError} that names key paths and variables, never a value.
 */
export async function loadServerConfig(
  env: ConfigEnv,
  lookup: ServerConfigLookup,
): Promise<LoadedServerConfig> {
  const found = await findServerConfig(env, lookup);
  if (found === undefined) return { origin: "none", file: {} };
  const file = validateServerConfig(
    parseServerConfigText(found.text, found.location),
    found.location,
  );
  const conflicts = envConflicts(file, env);
  if (conflicts.length > 0) throw new ServerConfigError(found.location, conflicts);
  return { origin: found.origin, location: found.location, file };
}
