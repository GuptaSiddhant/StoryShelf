/**
 * The image's deployment-shaped settings that are not adapters, from the config file (ADR 0056): the
 * proxy the client address is read from, the portal's brand and sign-in text, the operator limits
 * (retention, uploads, viewports, AI budgets) and the outbound allow-list. Each fills the option the
 * Fly demo's instance (`apps/fly-app/instance.ts`) builds from its own environment.
 */
import {
  fileValue,
  OPERATOR_SETTINGS,
  serverSetting,
  type AiSettings,
  type AuthUiConfig,
  type ServerConfigFile,
  type ShelfConfig,
  type UIConfig,
} from "@storyshelf/core/config";
import { imageFile, nonEmpty, type Env, type ImageFile } from "./file.ts";

/**
 * `trustProxy`, or `fly` on Fly (the platform sets `FLY_APP_NAME`) when the file leaves it out, so
 * rate limits key on `Fly-Client-IP` and not the proxy (#911). `false` opts out, on Fly too.
 */
export function trustProxyFrom(file: ImageFile, env: Env): ShelfConfig["trustProxy"] {
  const declared = file.trustProxy;
  if (declared === undefined)
    return nonEmpty(env["FLY_APP_NAME"]) === undefined ? undefined : "fly";
  return declared === false ? undefined : declared;
}

/** The sign-in page's text, or undefined while none is set; the public link takes its default label. */
function authUiFrom(file: ImageFile): AuthUiConfig | undefined {
  const { publicLink, ...text } = file.branding?.signIn ?? {};
  const out: AuthUiConfig = { ...text };
  if (publicLink?.href !== undefined) {
    out.publicLink = {
      href: publicLink.href,
      label: publicLink.label ?? serverSetting("branding.signIn.publicLink.label").default,
    };
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** The portal's brand (`branding.name`, `branding.logoUrl`) and sign-in text; undefined while none is set. */
export function uiFrom(file: ImageFile): UIConfig | undefined {
  const { name, logoUrl: logo } = file.branding ?? {};
  const auth = authUiFrom(file);
  if (name === undefined && logo === undefined && auth === undefined) return undefined;
  return {
    ...(name === undefined ? {} : { name }),
    ...(logo === undefined ? {} : { logo }),
    ...(auth === undefined ? {} : { auth }),
  };
}

/** Set `value` at the dot path `path` of `target`, making the objects on the way. */
function setAt(target: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split(".");
  const last = segments.pop() ?? path;
  let node = target;
  for (const segment of segments) {
    node[segment] = { ...(node[segment] as Record<string, unknown> | undefined) };
    node = node[segment] as Record<string, unknown>;
  }
  node[last] = value;
}

/** The operator limits of `section` the file sets, at their options' paths (the file holds option values). */
function operatorOptions(
  file: ServerConfigFile,
  section: "config" | "ai",
): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  for (const setting of OPERATOR_SETTINGS) {
    const value = fileValue(file, setting.key);
    if ((setting.section ?? "config") === section && value !== undefined) {
      setAt(options, setting.option, value);
    }
  }
  return options;
}

/** The `ShelfConfig` limits (#1529) and the outbound allow-list (#1515) the file sets. */
export function operatorConfigFrom(file: ServerConfigFile): ShelfConfig {
  const config = operatorOptions(file, "config") as ShelfConfig;
  const { outbound } = imageFile(file);
  const updateCheck = fileValue(file, "updateCheck.enabled");
  return {
    ...config,
    ...(outbound === undefined ? {} : { outbound }),
    ...(typeof updateCheck === "boolean" ? { updateCheck } : {}),
  };
}

/** The AI settings (`ai.model`, `ai.dailyTokens`, `ai.callsPerProjectPerHour`) the file sets. */
export function aiSettingsFrom(file: ServerConfigFile): AiSettings {
  return operatorOptions(file, "ai");
}
