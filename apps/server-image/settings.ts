/**
 * The image's deployment-shaped settings that are not adapters: the scheduled build purge, the proxy
 * the client address is read from, and the portal's brand and sign-in text. Each mirrors what the Fly
 * demo's instance (`apps/fly-app/instance.ts`) reads, so the demo can run on the official image (#1088).
 */
import {
  parseTrustProxy,
  readSetting,
  type AuthUiConfig,
  type ShelfConfig,
  type UIConfig,
} from "@storyshelf/core/config";
import { BootRefusal, nonEmpty, type Env } from "./env.ts";

/**
 * `SHELF_PURGE_TTL_DAYS`: the scheduled build purge is opt-in (ADR 0039), so unset leaves it off and an
 * upgrade never starts deleting builds. A value that is not a positive whole number stops the boot.
 */
export function purgeTtlDaysFromEnv(env: Env): number | undefined {
  const raw = nonEmpty(readSetting(env, "SHELF_PURGE_TTL_DAYS"));
  if (raw === undefined) {
    return undefined;
  }
  if (!/^[1-9]\d*$/u.test(raw)) {
    throw new BootRefusal("SHELF_PURGE_TTL_DAYS must be a positive whole number of days");
  }
  return Number(raw);
}

/**
 * `SHELF_TRUST_PROXY`, or `fly` on Fly (the platform sets `FLY_APP_NAME`) when it is unset, so rate
 * limits key on `Fly-Client-IP` and not the proxy (#911). `SHELF_TRUST_PROXY=false` opts out.
 */
export function trustProxyFromEnv(env: Env): ShelfConfig["trustProxy"] {
  const declared = readSetting(env, "SHELF_TRUST_PROXY");
  return declared === undefined && nonEmpty(env["FLY_APP_NAME"]) !== undefined
    ? "fly"
    : parseTrustProxy(declared);
}

const AUTH_UI_TEXT = [
  ["title", "SHELF_AUTH_TITLE"],
  ["subtitle", "SHELF_AUTH_SUBTITLE"],
  ["passwordLabel", "SHELF_AUTH_PASSWORD_LABEL"],
  ["passwordPlaceholder", "SHELF_AUTH_PASSWORD_PLACEHOLDER"],
  ["submitLabel", "SHELF_AUTH_SUBMIT_LABEL"],
  ["ssoLabelTemplate", "SHELF_AUTH_SSO_LABEL"],
  ["helpText", "SHELF_AUTH_HELP_TEXT"],
  ["footerText", "SHELF_AUTH_FOOTER_TEXT"],
] as const;

/** The sign-in page's text from `SHELF_AUTH_*`; undefined while none is set. */
function authUiFromEnv(env: Env): AuthUiConfig | undefined {
  const out: AuthUiConfig = {};
  for (const [key, name] of AUTH_UI_TEXT) {
    const value = nonEmpty(readSetting(env, name));
    if (value !== undefined) {
      Object.assign(out, { [key]: value });
    }
  }
  const href = nonEmpty(readSetting(env, "SHELF_AUTH_PUBLIC_LINK_URL"));
  if (href !== undefined) {
    out.publicLink = {
      href,
      label:
        nonEmpty(readSetting(env, "SHELF_AUTH_PUBLIC_LINK_LABEL")) ?? "Browse without an account",
    };
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** The portal's brand (`SHELF_BRAND_NAME`, `SHELF_LOGO_URL`) and sign-in text; undefined while none is set. */
export function uiFromEnv(env: Env): UIConfig | undefined {
  const name = nonEmpty(readSetting(env, "SHELF_BRAND_NAME"));
  const logo = nonEmpty(readSetting(env, "SHELF_LOGO_URL"));
  const auth = authUiFromEnv(env);
  if (name === undefined && logo === undefined && auth === undefined) {
    return undefined;
  }
  return {
    ...(name === undefined ? {} : { name }),
    ...(logo === undefined ? {} : { logo }),
    ...(auth === undefined ? {} : { auth }),
  };
}
