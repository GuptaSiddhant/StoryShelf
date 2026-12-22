import type { FC } from "hono/jsx";
import { scriptNonce } from "./script-nonce.ts";

/**
 * An inline script of a portal page: the only way a page writes one. It carries the request's nonce
 * as its first attribute, which is what the policy and the swap guard (`swap-scripts.ts`) look for.
 */
export const InlineScript: FC<{ source: string }> = ({ source }) => (
  <script nonce={scriptNonce()} dangerouslySetInnerHTML={{ __html: source }} />
);
