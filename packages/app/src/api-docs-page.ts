/**
 * The interactive API docs page (`GET /api/v1/docs`): Swagger UI over `/api/v1/openapi.json`. Its
 * script and stylesheet load from jsDelivr at one exact `swagger-ui-dist` version, each with a
 * Subresource Integrity hash and `crossorigin`, so the browser runs only those exact bytes. Both
 * script tags carry the request's nonce, which is what the portal's script policy accepts
 * (`middleware/security-headers.ts`). To move to another version, take both hashes from that
 * version's npm tarball (`sha384`, base64).
 */
import { swaggerUI } from "@hono/swagger-ui";
import type { Context, Env, MiddlewareHandler } from "hono";
import { scriptNonceOf } from "./middleware/security-headers.ts";

/** The pinned `swagger-ui-dist` release. */
export const SWAGGER_UI_VERSION = "5.36.0";

const BASE = `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_UI_VERSION}`;

/** Each asset the page loads, with its integrity hash. */
export const SWAGGER_UI_ASSETS = {
  css: {
    url: `${BASE}/swagger-ui.css`,
    integrity: "sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc",
  },
  js: {
    url: `${BASE}/swagger-ui-bundle.js`,
    integrity: "sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+",
  },
} as const;

/** The page body: the pinned assets and the call that renders the document at `specUrl`. */
export function apiDocsBody(specUrl: string, nonce = ""): string {
  const { css, js } = SWAGGER_UI_ASSETS;
  return `
    <div id="swagger-ui"></div>
    <link rel="stylesheet" href="${css.url}" integrity="${css.integrity}" crossorigin="anonymous" />
    <script nonce="${nonce}" src="${js.url}" integrity="${js.integrity}" crossorigin="anonymous"></script>
    <script nonce="${nonce}">
      window.onload = () => {
        window.ui = SwaggerUIBundle({ dom_id: "#swagger-ui", url: ${JSON.stringify(specUrl)} });
      };
    </script>`;
}

/** The handler of the docs page. */
export function apiDocsPage(specUrl: string): MiddlewareHandler {
  return async (c: Context<Env, string>, next) =>
    await swaggerUI({
      url: specUrl,
      title: "StoryShelf API",
      manuallySwaggerUIHtml: () => apiDocsBody(specUrl, scriptNonceOf(c)?.value),
    })(c, next);
}
