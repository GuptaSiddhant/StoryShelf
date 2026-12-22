/**
 * Anti-framing and `nosniff` headers. Every answer the app sends carries
 * `X-Content-Type-Options: nosniff` unless it set one itself. A portal HTML page also carries
 * `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: DENY`, so only the portal
 * may frame it (a browser that knows `frame-ancestors` ignores the older header). Published files
 * (`/_/<id>/`, `/projects/<slug>/storybook/…`, `/_s/`, `/_r/`) and content hosts keep their own
 * headers: the portal frames them (ADR 0051).
 */
import { classifyHost, hostingOriginsOfConfig, type ShelfConfig } from "@storyshelf/core/config";
import type { Context, Next } from "hono";

/** The anti-framing headers of a portal page. */
export const FRAME_HEADERS = {
  "content-security-policy": "frame-ancestors 'self'",
  "x-frame-options": "DENY",
} as const;

/** Paths that serve a build's published files, or redirect to them. */
const PUBLISHED_PATH = /^\/(?:_[rs]?\/[^/]+\/|projects\/[^/]+\/storybook\/)/u;

/** Add the headers once the answer is known; mounted outside every other middleware. */
export function securityHeaders(
  config: Pick<ShelfConfig, "storybookHosting" | "publishedBaseDomain" | "publicBaseUrl">,
) {
  const origins = hostingOriginsOfConfig(config);
  return async (c: Context, next: Next): Promise<void> => {
    await next();
    const portal =
      origins === undefined || classifyHost(new URL(c.req.url).host, origins).kind === "portal";
    const framed =
      portal && !PUBLISHED_PATH.test(c.req.path) && isHtml(c.res.headers.get("content-type"));
    try {
      writeHeaders(c.res.headers, framed);
    } catch {
      // A redirect made by `Response.redirect`, or a fetched answer, has immutable headers.
      c.res = new Response(c.res.body, c.res);
      writeHeaders(c.res.headers, framed);
    }
  };
}

function isHtml(contentType: string | null): boolean {
  return (contentType ?? "").toLowerCase().startsWith("text/html");
}

/**
 * `nosniff` unless the answer set its own, and the frame policy of a portal page. A page that already
 * sends a policy keeps it: the frame policy is a second header, and browsers enforce every policy.
 */
function writeHeaders(headers: Headers, framed: boolean): void {
  if (!headers.has("x-content-type-options")) {
    headers.set("x-content-type-options", "nosniff");
  }
  if (framed) {
    headers.append("content-security-policy", FRAME_HEADERS["content-security-policy"]);
    headers.set("x-frame-options", FRAME_HEADERS["x-frame-options"]);
  }
}
