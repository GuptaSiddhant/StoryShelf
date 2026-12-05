/**
 * The text-to-value step of `storyshelf-server config migrate` (ADR 0056, decision 7): an
 * environment variable's text becomes the value its key holds in `storyshelf.server.jsonc`. Each
 * setting keeps the meaning its old reader gave the text (`SHELF_CAPTURE=off`, `SHELF_TRUST_PROXY=0`),
 * and a value is accepted only when the key's own schema takes it and it carries no credential.
 */
import { OPERATOR_SETTINGS, parseOperatorSetting } from "../config-env.ts";
import { credentialPaths } from "./file-credentials.ts";
import type { ServerSetting } from "./types.ts";

/** `SHELF_TRUST_PROXY`'s text, as `parseTrustProxy` read it; off is `false` (it also opts out on Fly). */
function trustProxyValue(raw: string): unknown {
  if (raw === "false" || raw === "0") return false;
  if (raw === "fly") return "fly";
  if (/^\d+$/u.test(raw)) return Number(raw);
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** The settings whose old reader gave the text its own meaning. */
const SPECIAL: Readonly<Record<string, (raw: string) => unknown>> = {
  "capture.enabled": (raw) => raw !== "off",
  "capture.reusePages": (raw) => !["0", "false"].includes(raw),
  "observability.enabled": (raw) => raw === "true",
  "notifications.smtp.secure": (raw) => raw === "1" || raw === "true",
  trustProxy: trustProxyValue,
};

const OPERATOR_BY_KEY = new Map(OPERATOR_SETTINGS.map((setting) => [setting.key, setting]));

/** A comma-separated list, as the list settings (`SHELF_READ_ONLY_ACCOUNTS`) take it. */
function listOf(raw: string): string[] {
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** The values `raw` could stand for, in the order they are tried against the schema. */
function candidates(setting: ServerSetting, raw: string): unknown[] {
  const special = SPECIAL[setting.key];
  if (special !== undefined) return [special(raw)];
  const operator = OPERATOR_BY_KEY.get(setting.key);
  if (operator !== undefined) {
    try {
      return [parseOperatorSetting(operator, raw)];
    } catch {
      return [];
    }
  }
  const number = /^-?\d+(?:\.\d+)?$/u.test(raw) ? [Number(raw)] : [];
  const boolean = raw === "true" || raw === "false" ? [raw === "true"] : [];
  return [raw, ...number, ...boolean, listOf(raw)];
}

/**
 * The file value of `setting` from its variable's text, or undefined when no reading of the text
 * is valid for the key (or it carries a credential). Never throws, never echoes the text.
 */
export function fileValueFromEnv(setting: ServerSetting, raw: string): unknown {
  const text = raw.trim();
  return candidates(setting, text).find(
    (value) =>
      setting.schema.safeParse(value).success && credentialPaths(value, setting.key).length === 0,
  );
}
