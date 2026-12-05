/**
 * What may never be in the config file (ADR 0056, decision 4): a secret-shaped key, and a URL that
 * carries a credential (user info, or a query parameter named like a secret). Credentials belong in
 * the secret variables; the checks name the key path only.
 */

/** A key whose name ends like this is secret-shaped, whatever the registry says about it. */
export const SECRET_SHAPED_KEY = /(?:password|secret|token|privatekey)$/iu;

/**
 * Query parameters that carry a credential once normalised (lower case, no `-` or `_`): ADR 0056's
 * `key`, `token`, `apikey`, `access_token`, `signature` and `password`, matched by their ending so
 * `x-api-key`, `sas_token` or `X-Amz-Signature` count too.
 */
const SECRET_PARAMETER = /(?:key|token|signature|password|secret|sig|credential)$/u;

/** A value that names a scheme (`https://`, `wss://`, `postgres://`) is checked as a URL. */
const URL_LIKE = /^[a-z][\d+.a-z-]*:\/\//iu;

/** Whether `name` is a secret-shaped key. */
export function isSecretShapedKey(name: string): boolean {
  return SECRET_SHAPED_KEY.test(name);
}

function isSecretParameter(name: string): boolean {
  return SECRET_PARAMETER.test(name.toLowerCase().replaceAll(/[-_]/gu, ""));
}

/** Whether the URL in `text` carries user info or a secret-named query parameter. */
export function urlCarriesCredential(text: string): boolean {
  if (!URL_LIKE.test(text)) return false;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  if (url.username !== "" || url.password !== "") return true;
  return [...url.searchParams.keys()].some((name) => isSecretParameter(name));
}

/** The paths under `path` (a value's own key path) whose string is a URL carrying a credential. */
export function credentialPaths(value: unknown, path: string): string[] {
  if (typeof value === "string") return urlCarriesCredential(value) ? [path] : [];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => credentialPaths(item, `${path}[${index}]`));
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => credentialPaths(item, `${path}.${key}`));
  }
  return [];
}
