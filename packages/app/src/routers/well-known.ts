import type { Auth } from "@storyshelf/core/auth";
import type { Context } from "hono";
import type { ShelfRouter } from "../app-types.ts";
import { API_DOCS_URL, OPENAPI_MEDIA_TYPE } from "../middleware/link-header.ts";
import { notificationOrigin } from "../notifications-pause.ts";
import { getStore } from "../store.ts";

/** One SSO-capable login method with its IdP reply URLs. */
interface SsoProviderLink {
  id: string;
  label: string;
  redirectUris: string[];
}

/** SSO-capable login methods (oauth buttons + SSO) with IdP reply URLs. */
function ssoProviders(auth: Auth, origin: string): SsoProviderLink[] {
  return auth
    .loginMethods()
    .filter((method) => method.kind === "oauth" || method.kind === "sso")
    .map((method) => ({
      id: method.id,
      label: method.label,
      redirectUris:
        method.kind === "sso"
          ? [
              `${origin}/api/auth/sso/callback/${method.id}`,
              `${origin}/api/auth/sso/saml2/sp/acs/${method.id}`,
            ]
          : [`${origin}/api/auth/callback/${method.id}`],
    }));
}

/**
 * The origin of this interactive, request-bound document (ADR 0007, decision 6): the confirmed
 * public origin, else the address the request came in on (the one place besides OAuth redirect
 * URIs where authentication may use it).
 */
async function requestOrigin(c: Context): Promise<string> {
  const { publicOrigin, config } = getStore();
  const own = new URL(c.req.url).origin;
  return publicOrigin ? await publicOrigin.authOrigin(own) : (config.publicBaseUrl ?? own);
}

/**
 * The RFC 9727 api-catalog. Absolute URLs only from a confirmed public origin; otherwise relative
 * references (RFC 9264), never the request's Host.
 */
async function apiCatalog(): Promise<object> {
  const origin = await notificationOrigin(getStore());
  const base = origin ?? "";
  return {
    linkset: [
      {
        anchor: `${base}/api/v1/`,
        "service-desc": [{ href: `${base}/api/v1/openapi.json`, type: OPENAPI_MEDIA_TYPE }],
        "service-doc": [{ href: API_DOCS_URL, type: "text/html" }],
        status: [{ href: `${base}/api/v1/health`, type: "application/json" }],
      },
    ],
  };
}

/** Register public relying-party helper documents (no auth required). */
export function registerWellKnown(app: ShelfRouter, auth: Auth): void {
  app.on(["GET", "HEAD"], "/.well-known/api-catalog", async (c) => {
    c.header(
      "Content-Type",
      'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
    );
    c.header("Cache-Control", "public, max-age=3600");
    return c.body(JSON.stringify(await apiCatalog()));
  });

  app.get("/.well-known/openid-configuration", async (c) => {
    const origin = await requestOrigin(c);
    const providers = ssoProviders(auth, origin);
    return c.json(
      {
        issuer: origin,
        note: "StoryShelf is an OpenID Connect relying party, not an identity provider. This document helps operators register redirect URIs with their provider; it is not provider metadata.",
        response_types_supported: ["code"],
        scopes_supported: ["openid", "email", "profile"],
        redirect_uris: providers.flatMap((provider) => provider.redirectUris),
        providers: providers.map((method) => ({ id: method.id, label: method.label })),
      },
      200,
      { "Cache-Control": "public, max-age=300" },
    );
  });

  // oxlint-disable-next-line typescript/promise-function-async -- Hono handler may return Response directly
  app.get("/.well-known/change-password", (c) => c.redirect("/profile", 302));
}
