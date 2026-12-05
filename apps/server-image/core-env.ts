/**
 * Core's own readers of email, web push, Figma, git connections, the integration switch and
 * OpenTelemetry still take an environment object (`smtpPresetFromEnv(env)`, `gitFromEnv(env)`, …).
 * The image no longer reads those settings from the process environment (they refuse boot there):
 * it rebuilds the object those readers take from the config file, through the registry's names, and
 * adds the secrets, which stay in the environment. Nothing here is written to `process.env`.
 */
import { FILE_SETTINGS, fileValue, type ServerConfigFile } from "@storyshelf/core/config";
import type { Env } from "./file.ts";

/** The key prefixes whose settings core reads by their environment names. */
export const CORE_READ_PREFIXES = [
  "notifications.",
  "integrations.",
  "design.",
  "git.",
  "observability.",
] as const;

/** A file value as the text its reader parses: lists comma-separated, the rest as written. */
export function envText(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => envText(item)).join(",");
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * `env` plus, for every setting under {@link CORE_READ_PREFIXES} that the file sets, its value under
 * the name core reads it by. The environment cannot hold those names itself (`refuseRemovedSettings`),
 * so nothing is overridden.
 */
export function coreEnv(file: ServerConfigFile, env: Env): Env {
  const fromFile: Record<string, string> = {};
  for (const setting of FILE_SETTINGS) {
    const [name] = setting.env;
    const value = fileValue(file, setting.key);
    const read = CORE_READ_PREFIXES.some((prefix) => setting.key.startsWith(prefix));
    if (read && name !== undefined && value !== undefined) fromFile[name] = envText(value);
  }
  return { ...env, ...fromFile };
}
