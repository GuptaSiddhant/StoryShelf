import { getStore } from "../store.ts";

/**
 * The nonce of the request's script policy (`middleware/security-headers.ts`), for a `<script>` a
 * portal page writes. Reading it marks the answer as a portal page, so one served beside published
 * files (the Storybook viewer) carries the policy too. Undefined where no middleware ran: a story,
 * or a hand-built store in a test.
 */
export function scriptNonce(): string | undefined {
  const nonce = getStore().scriptNonce;
  if (!nonce) {
    return undefined;
  }
  nonce.used = true;
  return nonce.value;
}
