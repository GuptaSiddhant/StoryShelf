import {
  loadServerConfig,
  type LoadedServerConfig,
  OUTBOUND_ALLOW_HOSTS_ENV,
  OUTBOUND_ALLOW_HTTP_ENV,
  outboundLogFields,
  resolveOperatorConfig,
  resolveOutboundConfig,
  type ShelfOptions,
} from "@storyshelf/core/config";
import { createShelfLogger } from "@storyshelf/core/logger";
import { readFile } from "node:fs/promises";
import { access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { appsConstructed } from "../app-count.ts";
import type { ShelfApp, ShelfAppMode } from "../app-types.ts";
import { createShelfApp } from "../index.tsx";
import { isShelfInstance, type InstanceEnv, type ShelfInstance } from "../instance-definition.ts";
import { serverConfigView } from "../server-config-view.ts";
import { missingPeerHint } from "./missing-peer.ts";

/** Entry filenames tried in order, relative to the instance directory, when nothing names the module. */
export const INSTANCE_ENTRIES = [
  "src/index.ts",
  "src/index.js",
  "src/index.mjs",
  "server.ts",
  "server.js",
  "server.mjs",
  "index.ts",
  "index.js",
  "index.mjs",
] as const;

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** `package.json#storyshelf.server` of `dir`, or undefined. */
async function configuredEntry(dir: string): Promise<string | undefined> {
  try {
    const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as {
      storyshelf?: { server?: unknown };
    };
    const server = pkg.storyshelf?.server;
    return typeof server === "string" && server !== "" ? server : undefined;
  } catch {
    return undefined;
  }
}

/** The instance module: `--entry`, else `package.json#storyshelf.server`, else the first usual name. */
export async function resolveInstanceEntry(dir: string, entry?: string): Promise<string> {
  const named = entry ?? (await configuredEntry(dir));
  if (named !== undefined) {
    const file = resolve(dir, named);
    if (await exists(file)) return file;
    throw new Error(
      `Instance module ${file} does not exist (${entry === undefined ? "package.json#storyshelf.server" : "--entry"}).`,
    );
  }
  for (const candidate of INSTANCE_ENTRIES) {
    const full = join(dir, candidate);
    // oxlint-disable-next-line no-await-in-loop -- probe candidates in order, return the first hit
    if (await exists(full)) return full;
  }
  throw new Error(
    `No instance module in ${dir}. Pass --entry <file>, set "storyshelf": { "server": "<file>" } in package.json, or use one of ${INSTANCE_ENTRIES.join(", ")}.`,
  );
}

/** Whether `value` has the shape of a created app: a fetch handler and a lifecycle. */
export function isShelfApp(value: unknown): value is ShelfApp {
  const candidate = value as { fetch?: unknown; lifecycle?: { setup?: unknown } } | null;
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    typeof candidate.fetch === "function" &&
    typeof candidate.lifecycle?.setup === "function"
  );
}

/** A loaded instance module: its definition, its path and how many apps existed before it loaded. */
export interface LoadedInstance {
  instance: ShelfInstance;
  entry: string;
  /** The instance project's directory, where `storyshelf.server.jsonc` may sit beside `package.json`. */
  dir: string;
  /** Apps constructed in this process before the module was imported. */
  appsBefore: number;
}

const CONTRACT =
  "Export `defineShelfInstance(async (env) => options)` from @storyshelf/app: the instance module exports configuration, and `storyshelf-server` creates the app for the command it runs.";

/** Import `file`; a missing optional peer fails with the guided message (subpath, range, install line). */
async function importModule(file: string): Promise<{ default?: unknown; app?: unknown }> {
  try {
    return (await import(pathToFileURL(file).href)) as { default?: unknown; app?: unknown };
  } catch (error) {
    const hint = missingPeerHint(error);
    if (hint === undefined) throw error;
    throw new Error(`${file} could not be loaded. ${hint}`, { cause: error });
  }
}

/**
 * Import the instance module and take its definition (the default export). A module that exports a
 * constructed app, or built one while importing, is refused: its app would have set up, migrated
 * and started its consumer before the bin knew which command runs.
 */
export async function loadInstance(dir: string, entry?: string): Promise<LoadedInstance> {
  const file = await resolveInstanceEntry(resolve(dir), entry);
  const appsBefore = appsConstructed();
  const mod = await importModule(file);
  if (isShelfApp(mod.default) || isShelfApp(mod.app)) {
    throw new Error(`${file} exports a constructed app. ${CONTRACT}`);
  }
  if (appsConstructed() > appsBefore) {
    throw new Error(`${file} constructed an app while loading. ${CONTRACT}`);
  }
  if (!isShelfInstance(mod.default)) {
    throw new Error(`${file} has no instance definition as its default export. ${CONTRACT}`);
  }
  return { instance: mod.default, entry: file, dir: resolve(dir), appsBefore };
}

/** An instance ready to run a command: the app in its mode, the options and the config file. */
export interface BuiltInstance extends LoadedInstance {
  app: ShelfApp;
  options: ShelfOptions;
  config: LoadedServerConfig;
}

/**
 * Load and validate the config file (ADR 0056; `doctor` passes the one it already loaded), call the
 * factory with it, then create the one app of this process in `mode`. The factory runs after the bin
 * loaded `.env`; it may throw (a missing setting), which the caller reports. An app built before
 * this one (by the factory or an import) fails the run.
 */
export async function buildInstance(
  loaded: LoadedInstance,
  mode: ShelfAppMode,
  env: InstanceEnv,
  preloaded?: LoadedServerConfig,
): Promise<BuiltInstance> {
  const config = preloaded ?? (await loadServerConfig(env, { projectDir: loaded.dir }));
  const options = withEnvSettings(await loaded.instance.factory(env, config.file), env, mode);
  if (appsConstructed() !== loaded.appsBefore) {
    throw new Error(`${loaded.entry} constructed an app besides the bin's. ${CONTRACT}`);
  }
  return {
    ...loaded,
    options,
    config,
    app: createShelfApp(options, { mode, serverConfig: serverConfigView(config, env) }),
  };
}

/**
 * The boot log of the outbound policy: the list as host names, a warning when code options hide
 * the variables, and one when `allowHttp` is on with nothing listed (it then opens no host, which
 * an instance upgraded from a release where it opened every host needs to say).
 */
function logOutbound(
  logger: NonNullable<ShelfOptions["logger"]>,
  resolution: ReturnType<typeof resolveOutboundConfig>,
): void {
  const fields = outboundLogFields(resolution.outbound);
  if (resolution.envIgnored) {
    logger.warn(
      { ignored: [OUTBOUND_ALLOW_HOSTS_ENV, OUTBOUND_ALLOW_HTTP_ENV] },
      "config.outbound is set in code options; the outbound variables are ignored",
    );
  }
  if (fields.allowHttp && fields.allowHosts.length === 0) {
    logger.warn(
      { source: resolution.source },
      "outbound allowHttp is on but no host is allow-listed, so it has no effect: plain http applies only to hosts in outbound.allowHosts (SHELF_OUTBOUND_ALLOW_HOSTS)",
    );
  }
  logger.info({ ...fields, source: resolution.source }, "outbound allow-list");
}

/** The boot log of the operator limits: which came from the environment, which code options hid. */
function logOperator(
  logger: NonNullable<ShelfOptions["logger"]>,
  resolution: ReturnType<typeof resolveOperatorConfig>,
): void {
  if (resolution.envIgnored.length > 0) {
    logger.warn(
      { ignored: resolution.envIgnored },
      "these settings are set in code options; the variables are ignored",
    );
  }
  if (resolution.fromEnv.length > 0) {
    logger.info({ settings: resolution.fromEnv }, "operator settings read from the environment");
  }
}

/**
 * The one env-to-config step of every entry point (the bin runs it for `storyshelf-server`, so the
 * Docker image, the Fly app and scaffolded servers share it): the operator's outbound allow-list
 * (#1515) and limits (#1529: retention, upload limits, viewports). An explicit option in code wins
 * over its variable; a bad value refuses boot in every command, naming the setting. `serve` logs
 * what the environment set, as setting names only.
 */
export function withEnvSettings(
  options: ShelfOptions,
  env: InstanceEnv,
  mode: ShelfAppMode,
): ShelfOptions {
  const resolution = resolveOutboundConfig(env, options.config?.outbound);
  const operator = resolveOperatorConfig(env, options.config);
  if (mode === "serve") {
    const logger = options.logger ?? createShelfLogger();
    logOutbound(logger, resolution);
    logOperator(logger, operator);
  }
  if (operator.fromEnv.length === 0 && resolution.source !== "env") {
    return options;
  }
  const config =
    resolution.source === "env"
      ? { ...operator.config, outbound: resolution.outbound }
      : operator.config;
  return { ...options, config };
}
