/**
 * The image's deployment-shaped settings that are not adapters: the proxy
 * the client address is read from, and the portal's brand and sign-in text. Each mirrors what the Fly
 * demo's instance (`apps/fly-app/instance.ts`) reads, so the demo can run on the official image (#1088).
 */
import {
  envNameOf,
  parseTrustProxy,
  serverSetting,
  readSetting,
  type AuthUiConfig,
  type ShelfConfig,
  type UIConfig,
} from "@storyshelf/core/config";
import { nonEmpty, type Env } from "./env.ts";

/**
 * `SHELF_TRUST_PROXY`, or `fly` on Fly (the platform sets `FLY_APP_NAME`) when it is unset, so rate
 * limits key on `Fly-Client-IP` and not the proxy (#911). `SHELF_TRUST_PROXY=false` opts out.
 */
export function trustProxyFromEnv(env: Env): ShelfConfig["trustProxy"] {
  const declared = readSetting(env, envNameOf("trustProxy"));
  return declared === undefined && nonEmpty(env["FLY_APP_NAME"]) !== undefined
    ? "fly"
    : parseTrustProxy(declared);
}

/** The sign-in page's text options, each read from its registry row's environment name. */
const AUTH_UI_TEXT = (
  [
    "title",
    "subtitle",
    "passwordLabel",
    "passwordPlaceholder",
    "submitLabel",
    "ssoLabelTemplate",
    "helpText",
    "footerText",
  ] as const
).map((key) => [key, envNameOf(`branding.signIn.${key}`)] as const);

/** The sign-in page's text from `SHELF_AUTH_*`; undefined while none is set. */
function authUiFromEnv(env: Env): AuthUiConfig | undefined {
  const out: AuthUiConfig = {};
  for (const [key, name] of AUTH_UI_TEXT) {
    const value = nonEmpty(readSetting(env, name));
    if (value !== undefined) {
      Object.assign(out, { [key]: value });
    }
  }
  const href = nonEmpty(readSetting(env, envNameOf("branding.signIn.publicLink.href")));
  if (href !== undefined) {
    out.publicLink = {
      href,
      label:
        nonEmpty(readSetting(env, envNameOf("branding.signIn.publicLink.label"))) ??
        serverSetting("branding.signIn.publicLink.label").default,
    };
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** The portal's brand (`SHELF_BRAND_NAME`, `SHELF_LOGO_URL`) and sign-in text; undefined while none is set. */
export function uiFromEnv(env: Env): UIConfig | undefined {
  const name = nonEmpty(readSetting(env, envNameOf("branding.name")));
  const logo = nonEmpty(readSetting(env, envNameOf("branding.logoUrl")));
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
