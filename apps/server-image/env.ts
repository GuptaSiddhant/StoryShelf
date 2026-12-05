import type { ShelfOptions, StorybookHostingConfig } from "@storyshelf/core/config";
import { envNameOf, serverSetting } from "@storyshelf/core/config";
/**
 * What the product image decides from the config file and the environment's secrets (ADR 0056):
 * sign-in, whether capture runs, Storybook hosting and the runner's tunables. The adapters are in
 * `database.ts` and `storage.ts`, the browsers in `browsers.ts`. A refusal names the key or the
 * variable, never a value.
 */
import { createRequire } from "node:module";
import { BootRefusal, nonEmpty, type Env, type ImageFile } from "./file.ts";

export { BootRefusal, nonEmpty, type Env } from "./file.ts";

/**
 * Whether this image has a browser to capture with: the `-hosting` variant drops `playwright-core`
 * from its `node_modules`, so it does not resolve there.
 */
export function hasCaptureBrowser(
  resolve: (id: string) => string = createRequire(import.meta.url).resolve,
): boolean {
  try {
    resolve("playwright-core");
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether capture runs: `capture.enabled`, else whether the image has a browser. The `-hosting`
 * variant bakes `capture.enabled: false` into its own file, and keeps capture off when a user's file
 * replaces that one and leaves the key out; asking it for capture refuses.
 */
export function captureEnabled(file: ImageFile, hasBrowser: boolean): boolean {
  const declared = file.capture?.enabled;
  if (declared === true && !hasBrowser) {
    throw new BootRefusal(
      "capture.enabled is true, but this image has no browser (the -hosting variant): use the full image or set capture.enabled to false",
    );
  }
  return declared ?? hasBrowser;
}

/** The runner's tunables from `capture.*`, each only when the file sets it (else the runner sizes it). */
export function runnerOptionsFrom(file: ImageFile): {
  concurrency?: number;
  navigationTimeoutMs?: number;
  recycleBrowserEvery?: number;
  reusePages?: boolean;
} {
  const { concurrency, navigationTimeoutMs, recycleBrowserEvery, reusePages } = file.capture ?? {};
  return Object.fromEntries(
    Object.entries({ concurrency, navigationTimeoutMs, recycleBrowserEvery, reusePages }).filter(
      ([, value]) => value !== undefined,
    ),
  );
}

/** `testing.images` and `testing.compare` from `imageEngine` (the engine and the diff workers). */
export function imageOptionsFrom(
  file: ImageFile,
): Pick<NonNullable<ShelfOptions["testing"]>, "images" | "compare"> {
  const { kind, diffWorkers } = file.imageEngine ?? {};
  return {
    ...(kind === undefined ? {} : { images: { engine: kind } }),
    ...(diffWorkers === undefined ? {} : { compare: { threads: diffWorkers } }),
  };
}

/**
 * `storybookHosting` (ADR 0051): `trusted` by default, `sandboxed`, or `subdomain` with its
 * `baseDomain`. `createShelfApp` checks the rest (an https `publicBaseUrl`, the `__Host-` cookie).
 */
export function storybookHostingFrom(file: ImageFile): StorybookHostingConfig | undefined {
  const { mode, baseDomain } = file.storybookHosting ?? {};
  if (mode === "subdomain") {
    if (baseDomain === undefined) {
      throw new BootRefusal("storybookHosting.mode subdomain needs storybookHosting.baseDomain");
    }
    return { mode, baseDomain };
  }
  if (baseDomain !== undefined) {
    throw new BootRefusal(
      "storybookHosting.baseDomain applies to storybookHosting.mode subdomain only",
    );
  }
  return mode === undefined ? undefined : { mode };
}

/** How the image signs people in: the local password admin, or nobody (an explicit `auth.mode: "none"`). */
export type ImageAuth =
  | { mode: "password"; password: string; email: string; secret: string }
  | { mode: "none" };

/** The shortest `SHELF_SECRET` sign-in accepts (the auth engine's own rule). */
const MIN_SECRET_LENGTH = 32;

const PASSWORD_ENV = envNameOf("auth.admin.password");
const SECRET_ENV = envNameOf("secret");

const AUTH_MODE_HINT = `set ${PASSWORD_ENV} and ${SECRET_ENV} (at least 32 characters) to sign in, or auth.mode "none" in the config file to run with every route open`;

/**
 * Sign-in is on unless `auth.mode` is `none`: a missing variable never turns it off. The password and
 * `SHELF_SECRET` are secrets, read from the environment; the secret must be at least 32 characters.
 * The image has no OIDC sign-in, so `auth.oidc` refuses rather than being ignored.
 */
export function authFrom(file: ImageFile, env: Env): ImageAuth {
  if (file.auth?.oidc !== undefined) {
    throw new BootRefusal(
      "auth.oidc: the stock image signs in with the password admin only; OIDC needs a create-storyshelf project",
    );
  }
  const password = nonEmpty(env[PASSWORD_ENV]);
  if (file.auth?.mode === "none") {
    if (password !== undefined) {
      throw new BootRefusal(`auth.mode is none and ${PASSWORD_ENV} is set: unset one of them`);
    }
    return { mode: "none" };
  }
  return passwordAuth(file, env, password);
}

/** The password mode's settings: the password and the secret are both required. */
function passwordAuth(file: ImageFile, env: Env, password: string | undefined): ImageAuth {
  const secret = nonEmpty(env[SECRET_ENV]);
  if (password === undefined) throw new BootRefusal(`${PASSWORD_ENV} is unset: ${AUTH_MODE_HINT}`);
  if (secret === undefined) throw new BootRefusal(`${SECRET_ENV} is unset: ${AUTH_MODE_HINT}`);
  // Checked again by createShelfAuth; refused here too, before any adapter is created.
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new BootRefusal(
      `${SECRET_ENV} is shorter than ${MIN_SECRET_LENGTH} characters: ${AUTH_MODE_HINT}`,
    );
  }
  const email = file.auth?.admin?.email ?? serverSetting("auth.admin.email").default;
  return { mode: "password", password, email, secret };
}

/** Whether a listen address reaches only this machine (so an open server is not exposed). */
export function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "::1" || hostname.startsWith("127.");
}
