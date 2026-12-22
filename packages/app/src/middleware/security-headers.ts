/**
 * Script policy, anti-framing and `nosniff` headers. Every answer the app sends carries
 * `X-Content-Type-Options: nosniff` unless it set one itself. A portal HTML page also carries
 * `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: DENY`, so only the portal
 * may frame it (a browser that knows `frame-ancestors` ignores the older header), and a script
 * policy with a nonce minted for that request, so only the scripts the page itself wrote run
 * (#1679). Published files
 * (`/_/<id>/`, `/projects/<slug>/storybook/…`, `/_s/`, `/_r/`) and content hosts keep their own
 * headers: the portal frames them (ADR 0051). A page of the app under those paths (the Storybook
 * viewer, its Preparing page) still gets the script policy: it is told apart by having read the nonce.
 */
import { classifyHost, hostingOriginsOfConfig, type ShelfConfig } from "@storyshelf/core/config";
import type { Context, Next } from "hono";
import type { ScriptNonce } from "../store.ts";

/** The anti-framing headers of a portal page. */
export const FRAME_HEADERS = {
  "content-security-policy": "frame-ancestors 'self'",
  "x-frame-options": "DENY",
} as const;

const NONCE_KEY = "scriptNonce";
const NONCE_BYTES = 16;

/** The script policy of a page whose scripts carry `nonce`. */
export function scriptPolicy(nonce: string): string {
  return `script-src 'nonce-${nonce}' 'strict-dynamic'; object-src 'none'; base-uri 'none'`;
}

/** The request's nonce; undefined where `securityHeaders` is not mounted. Pages use `scriptNonce()`. */
export function scriptNonceOf(c: Context): ScriptNonce | undefined {
  return c.get(NONCE_KEY) as ScriptNonce | undefined;
}

function mintNonce(): ScriptNonce {
  const bytes = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  return { value: Buffer.from(bytes).toString("base64"), used: false };
}

/** Paths that serve a build's published files, or redirect to them. */
const PUBLISHED_PATH = /^\/(?:_[rs]?\/[^/]+\/|projects\/[^/]+\/storybook\/)/u;

/** Add the headers once the answer is known; mounted outside every other middleware. */
export function securityHeaders(
  config: Pick<ShelfConfig, "storybookHosting" | "publishedBaseDomain" | "publicBaseUrl">,
) {
  const origins = hostingOriginsOfConfig(config);
  return async (c: Context, next: Next): Promise<void> => {
    const nonce = mintNonce();
    c.set(NONCE_KEY, nonce);
    await next();
    const portal =
      origins === undefined || classifyHost(new URL(c.req.url).host, origins).kind === "portal";
    const policies = portal ? policiesOf(c, nonce) : NO_POLICIES;
    try {
      writeHeaders(c.res.headers, policies);
    } catch {
      // A redirect made by `Response.redirect`, or a fetched answer, has immutable headers.
      c.res = new Response(c.res.body, c.res);
      writeHeaders(c.res.headers, policies);
    }
  };
}

/** The policies one answer gets; an answer that is not an app page gets none. */
interface PagePolicies {
  script?: string;
  frame?: string;
}

const NO_POLICIES: PagePolicies = {};

/** What the portal's answer gets: both on a page, the script policy alone beside published files. */
function policiesOf(c: Context, nonce: ScriptNonce): PagePolicies {
  if (!isHtml(c.res.headers.get("content-type"))) {
    return NO_POLICIES;
  }
  const script = scriptPolicy(nonce.value);
  if (PUBLISHED_PATH.test(c.req.path)) {
    return nonce.used ? { script } : NO_POLICIES;
  }
  return { script, frame: FRAME_HEADERS["content-security-policy"] };
}

function isHtml(contentType: string | null): boolean {
  return (contentType ?? "").toLowerCase().startsWith("text/html");
}

/**
 * `nosniff` unless the answer set its own, and the policies of a portal page. A page that already
 * sends a policy keeps it: this one is a second header, and browsers enforce every policy.
 */
function writeHeaders(headers: Headers, policies: PagePolicies): void {
  if (!headers.has("x-content-type-options")) {
    headers.set("x-content-type-options", "nosniff");
  }
  const value = [policies.script, policies.frame].filter((part) => part !== undefined).join("; ");
  if (value !== "") {
    headers.append("content-security-policy", value);
  }
  if (policies.frame !== undefined) {
    headers.set("x-frame-options", FRAME_HEADERS["x-frame-options"]);
  }
}
