import type { Context, Next } from "hono";

/** The public API guide, shared by the api-catalog document and the `Link` header (#1506). */
export const API_DOCS_URL = "https://storyshelf.js.org/guides/api/";

/** The media type of the OpenAPI document. */
export const OPENAPI_MEDIA_TYPE = "application/vnd.oai.openapi+json";

/** RFC 8288 discovery links; the first two are relative, so no Host is ever read (AGENTS.md). */
const LINK_VALUE = [
  `</.well-known/api-catalog>; rel="api-catalog"`,
  `</api/v1/openapi.json>; rel="service-desc"; type="${OPENAPI_MEDIA_TYPE}"`,
  `<${API_DOCS_URL}>; rel="service-doc"`,
].join(", ");

/** Paths that are not pages: API answers, assets and signed Storybook URLs. */
const SKIPPED_PREFIXES = ["/api/", "/assets/", "/_s/", "/_r/"] as const;

/**
 * Advertise the API on HTML page responses with a `Link` header (RFC 8288, #1506). Only a
 * successful or error HTML answer to GET/HEAD gets it; API, asset and token routes never do.
 */
export function linkHeader() {
  return async (c: Context, next: Next): Promise<void> => {
    await next();
    const { path, method } = c.req;
    if (
      (method !== "GET" && method !== "HEAD") ||
      SKIPPED_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
      !(c.res.headers.get("content-type") ?? "").startsWith("text/html")
    ) {
      return;
    }
    c.res.headers.append("Link", LINK_VALUE);
  };
}
