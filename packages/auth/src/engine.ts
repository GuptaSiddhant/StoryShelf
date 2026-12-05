import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
/**
 * Shelf auth engine: Better Auth protocol plumbing behind the Auth singleton.
 *
 * Sessions are wholesale Better Auth DB rows under our cookie name;
 * identities mirror into our `users` table (source of truth for roles,
 * memberships, and profile). All logins flow through engine endpoints
 * (mounted at `/api/auth/*`) — never through `createSession`, which exists
 * only for interface conformance and fails loudly.
 */
import { readOnlyAccountMatcher } from "@storyshelf/core/auth";
import { HOST_SESSION_COOKIE, SESSION_COOKIE } from "@storyshelf/core/types";
import { ulid } from "@storyshelf/core/utils";
import { betterAuth } from "better-auth";
import { baseAuthDateFields, baseAuthTables } from "./auth-tables.ts";
import { createShelfDbBridge } from "./db-bridge.ts";
import { buildAdapter, mirrorUser, recordSignIn } from "./engine/adapter-bridge.ts";
import { assertBaseUrl } from "./engine/base-url.ts";
import {
  assertNoReservedEndpointCollision,
  buildPlugins,
  buildSocialProviders,
  describeLoginMethods,
} from "./engine/login-methods.ts";
import { sendAuthMail } from "./engine/mail.ts";
import { engineRateLimit } from "./engine/rate-limit.ts";
import { readOnlyEngineGuard } from "./engine/read-only.ts";
import { assertAuthSecret, assertNoLibrarySecretOverride } from "./engine/secret.ts";
import { SSO_MANAGEMENT_PATHS } from "./engine/sso.ts";
import type { ShelfAuth, ShelfAuthInstance, ShelfAuthOptions } from "./engine/types.ts";

// The public surface stays here: option types and the provider id live in engine/types.ts.
export { ENGINE_PROVIDER_ID } from "./engine/types.ts";
export type {
  EngineSessionUser,
  ShelfAuth,
  ShelfAuthInstance,
  ShelfAuthOptions,
  ShelfOAuthProvider,
  ShelfPasskeyOptions,
  ShelfSocialProvider,
  ShelfSSOGroupSync,
  ShelfSSOOidc,
  ShelfSSOOptions,
  ShelfSSOProvider,
  ShelfSSOSaml,
} from "./engine/types.ts";

/**
 * Create the shelf auth engine over any DatabaseAdapter.
 *
 * Returns the raw instance (mount `auth.handler`, call `auth.api.*`) plus
 * the Auth singleton (check/destroySession, invites, descriptors).
 */
export function createShelfAuth(options: ShelfAuthOptions): ShelfAuth {
  const { db } = options;
  // A scheme-less base URL would only fail on the first request, as an unhandled rejection (#1431).
  assertBaseUrl(options.baseURL);
  // Never hand the library a missing or weak secret: it would fall back to its built-in default.
  assertAuthSecret(options.secret);
  assertNoLibrarySecretOverride();
  // Fail fast at boot (login descriptors and plugin paths are fixed at creation).
  describeLoginMethods(options);
  assertNoReservedEndpointCollision(options.plugins);
  const shelf = buildAuthInstance(options, db);
  return { auth: shelf, adapter: buildAdapter(shelf, db, options) };
}

/**
 * Build the Better Auth instance with shelf-curated defaults: email/password,
 * DB sessions under our cookie name, no cookie cache (revocation and
 * disabled-users bite immediately), ULID ids shared with our `users` table,
 * mirror hook on user creation.
 */
function buildAuthInstance(options: ShelfAuthOptions, db: DatabaseAdapter): ShelfAuthInstance {
  const expiresIn = 60 * 60 * 24 * (options.sessionExpiresInDays ?? 7);
  const socialProviders = buildSocialProviders(options);
  const auth = betterAuth({
    baseURL: options.baseURL,
    secret: options.secret,
    database: createShelfDbBridge(db, {
      tables: baseAuthTables,
      dateFields: baseAuthDateFields,
    }),
    emailAndPassword: {
      enabled: options.emailPassword ?? true,
      requireEmailVerification: false,
      // Invite-only local accounts: public email signup stays off so the
      // only credential origins are invite accept, env bootstrap, and SSO
      // provisioning (all write identities directly, never via sign-up).
      disableSignUp: true,
      // User-requested resets work only when a sender is configured;
      // admins can always re-invite regardless.
      ...(options.emailSender
        ? {
            sendResetPassword: async (input: {
              user: { email: string };
              url: string;
            }): Promise<void> => {
              await sendAuthMail(options, {
                to: input.user.email,
                subject: "Reset your StoryShelf password",
                text: `Reset your password here (single use): ${input.url}`,
              });
            },
          }
        : {}),
    },
    // Native socials are option bags per provider key; our preset-built
    // records match those shapes, so narrow past the generated union.
    ...(socialProviders ? { socialProviders: socialProviders as never } : {}),
    // Shelf SSO providers are code-driven recipes; runtime provider
    // management stays off (see SSO_MANAGEMENT_PATHS).
    ...(options.sso ? { disabledPaths: SSO_MANAGEMENT_PATHS } : {}),
    rateLimit: engineRateLimit(options.rateLimit?.enabled ?? null, options.logger ?? null),
    session: { expiresIn, updateAge: 60 * 60 * 24, cookieCache: { enabled: false } },
    advanced: advancedOptions(options),
    databaseHooks: databaseHooks(db, options),
    plugins: buildPlugins(options, db),
    ...readOnlyHooks(options),
  });
  // Narrowed to the shelf surface: handler mounting plus session reads.
  return auth;
}

/** Hooks mirroring a created user into the shelf table and recording each successful sign-in. */
function databaseHooks(
  db: DatabaseAdapter,
  options: ShelfAuthOptions,
): Record<"user" | "session", { create: { after: (created: unknown) => Promise<void> } }> {
  return {
    user: {
      create: {
        after: async (created: unknown): Promise<void> => {
          await mirrorUser(db, created, options);
        },
      },
    },
    session: {
      create: {
        after: async (created: unknown): Promise<void> => {
          await recordSignIn(db, created, options);
        },
      },
    },
  };
}

/** The `before` hook refusing read-only accounts (#1274); none when no account is read-only. */
function readOnlyHooks(
  options: ShelfAuthOptions,
): { hooks: { before: ReturnType<typeof readOnlyEngineGuard> } } | Record<string, never> {
  if ((options.readOnlyAccounts ?? []).length === 0) {
    return {};
  }
  return {
    hooks: { before: readOnlyEngineGuard(readOnlyAccountMatcher(options.readOnlyAccounts)) },
  };
}

/** The slice of Better Auth's `advanced` options the shelf sets. */
interface AdvancedOptions {
  database: { generateId: () => string };
  cookies: {
    session_token: { name: string; attributes: ReturnType<typeof sessionCookieAttributes> };
  };
  /** Attributes of every other cookie the library sets (OAuth `state`): `useSecureCookies: false` must not drop `Secure`. */
  defaultCookieAttributes?: { secure: true };
  /** Set to false for the `__Host-` cookie: the library would add `__Secure-` in front of the name. */
  useSecureCookies?: false;
  /**
   * The only header the engine reads a client address from (rate-limit key, session `ipAddress`).
   * The app overwrites it on every request it hands over, from its own resolver.
   */
  ipAddress: { ipAddressHeaders: ["x-forwarded-for"] };
  /**
   * Always false: the library skips its origin check whenever `NODE_ENV=test` unless this is stated,
   * so a deployment started with that value would accept a sign-in from any origin (#1431).
   */
  disableOriginCheck: false;
}

const ENGINE_IP_OPTIONS: AdvancedOptions["ipAddress"] = { ipAddressHeaders: ["x-forwarded-for"] };

/** Better Auth's `advanced` block: ULID ids and our session cookie (name and attributes). */
function advancedOptions(options: ShelfAuthOptions): AdvancedOptions {
  const attributes = sessionCookieAttributes(options.baseURL);
  if (options.hostSessionCookie === true) {
    // The library prefixes `__Secure-` to the name whenever it considers the cookie secure. Turning
    // that off and stating `secure: true` ourselves leaves the `__Host-` name as it is typed here.
    return {
      database: { generateId: (): string => ulid() },
      cookies: {
        session_token: { name: HOST_SESSION_COOKIE, attributes: { ...attributes, secure: true } },
      },
      useSecureCookies: false,
      defaultCookieAttributes: { secure: true },
      ipAddress: ENGINE_IP_OPTIONS,
      disableOriginCheck: false,
    };
  }
  return {
    database: { generateId: (): string => ulid() },
    cookies: { session_token: { name: SESSION_COOKIE, attributes } },
    ipAddress: ENGINE_IP_OPTIONS,
    disableOriginCheck: false,
  };
}

/**
 * The session cookie's attributes, stated here instead of left to Better Auth's defaults, so a
 * library upgrade cannot loosen them (`engine.test.ts` pins them). `SameSite=Lax` is what keeps a
 * cross-site form post from carrying the session to a cookie-authenticated write; `Secure` follows
 * the public URL (the app may sit behind a TLS-terminating proxy, so the request is not asked).
 */
function sessionCookieAttributes(baseURL: string): {
  httpOnly: true;
  sameSite: "lax";
  path: "/";
  secure: boolean;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: new URL(baseURL).protocol === "https:",
  };
}
