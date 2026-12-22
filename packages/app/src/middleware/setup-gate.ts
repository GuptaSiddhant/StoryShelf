import type { AdapterSetupResult } from "@storyshelf/core/adapter/setup";
import type { ResolvedShelfOptions } from "@storyshelf/core/config";
import type { Context, Next } from "hono";
import type { JobsWiring } from "../jobs-setup.ts";
import type { ServerRuntime } from "../runtime.ts";
import { jsonRefusal } from "./api-errors.ts";

export interface MiddlewareWiring extends ServerRuntime, Omit<JobsWiring, "consumer"> {
  options: ResolvedShelfOptions;
  getReady: () => Promise<AdapterSetupResult>;
}

/**
 * What the setup gate's 503 says of each failure: which adapter, never why. The gate answers before
 * authentication, so the error text stays in the log and on the admin Server page.
 */
function publicFailures(result: AdapterSetupResult): { category: string; kind: string }[] {
  return result.failures.map(({ category, kind }) => ({ category, kind }));
}

/** The System pages that report setup state themselves: the overview and the Server section. */
const SETUP_EXEMPT_PAGES: ReadonlySet<string> = new Set(["/admin", "/admin/server"]);

/**
 * Block requests until adapter setup settles; answer 503 naming the failed
 * adapters when setup failed. Health probes and the admin System page are
 * exempt (they report setup state themselves instead of being masked by
 * the gate — both are site-admin-gated where it matters).
 */
export function setupGate(getReady: () => Promise<AdapterSetupResult>) {
  // oxlint-disable-next-line typescript/no-invalid-void-type -- Hono middleware may not return Response
  return async (c: Context, next: Next): Promise<Response | void> => {
    if (c.req.path === "/api/v1/health" || SETUP_EXEMPT_PAGES.has(c.req.path)) {
      await next();
      return;
    }
    const result = await getReady();
    if (!result.ok) {
      return jsonRefusal(c, 503, "Adapters failed setup", { failures: publicFailures(result) });
    }
    await next();
  };
}
