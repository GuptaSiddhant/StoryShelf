/** Sign-in (the password admin, OIDC, read-only accounts) and the portal's brand and sign-in text. */
import { z } from "zod";
import { text } from "./schemas.ts";
import type { ServerSetting } from "./types.ts";

export const AUTH_ROWS = [
  {
    key: "auth.mode",
    schema: z.enum(["password", "none"]),
    default: "password",
    description:
      "`password` (default) signs in the local admin; `none` opens every route and must be chosen explicitly.",
    example: "password",
    secret: false,
    env: ["SHELF_AUTH"],
  },
  {
    key: "auth.admin.email",
    schema: z.email(),
    default: "admin@example.com",
    description: "The local admin's email (default `admin@example.com`).",
    example: "admin@example.com",
    secret: false,
    env: ["SHELF_ADMIN_EMAIL"],
  },
  {
    key: "auth.admin.password",
    schema: z.string().min(1),
    description: "The local admin's password; required with `auth.mode` `password`.",
    example: "<password>",
    secret: true,
    env: ["SHELF_ADMIN_PASSWORD"],
  },
  {
    key: "auth.readOnlyAccounts",
    schema: z.array(z.email()),
    description:
      "Emails of shared accounts that sign in and read but never write (comma-separated in the environment).",
    example: ["demo@example.com"],
    secret: false,
    env: ["SHELF_READ_ONLY_ACCOUNTS"],
  },
  {
    key: "auth.oidc.issuer",
    schema: z.url(),
    description: "The OIDC provider's issuer URL (a `create-storyshelf` project's sign-in).",
    example: "https://login.example.com",
    secret: false,
    env: ["SHELF_OIDC_ISSUER"],
  },
  {
    key: "auth.oidc.clientId",
    schema: text,
    description: "The OIDC client id.",
    example: "shelf",
    secret: false,
    env: ["SHELF_OIDC_CLIENT_ID"],
  },
  {
    key: "auth.oidc.clientSecret",
    schema: text,
    description: "The OIDC client secret.",
    example: "<client secret>",
    secret: true,
    env: ["SHELF_OIDC_CLIENT_SECRET"],
  },
] as const satisfies readonly ServerSetting[];

/** One sign-in text row: `branding.signIn.<name>`, read from `env` today. */
function signInText<Name extends string, Env extends string>(
  name: Name,
  env: Env,
  description: string,
  example: string,
): {
  key: `branding.signIn.${Name}`;
  schema: typeof text;
  description: string;
  example: string;
  secret: false;
  env: readonly [Env];
} {
  return {
    key: `branding.signIn.${name}`,
    schema: text,
    description,
    example,
    secret: false,
    env: [env],
  };
}

/** The sign-in page's text, in the order the image reads it. */
export const SIGN_IN_TEXT_ROWS = [
  signInText("title", "SHELF_AUTH_TITLE", "Page title (default “Sign in”).", "Acme Shelf"),
  signInText("subtitle", "SHELF_AUTH_SUBTITLE", "Subtitle under the title.", "Visual review"),
  signInText("passwordLabel", "SHELF_AUTH_PASSWORD_LABEL", "Password field label.", "Password"),
  signInText(
    "passwordPlaceholder",
    "SHELF_AUTH_PASSWORD_PLACEHOLDER",
    "Password field placeholder.",
    "Your password",
  ),
  signInText("submitLabel", "SHELF_AUTH_SUBMIT_LABEL", "Submit button label.", "Sign in"),
  signInText(
    "ssoLabelTemplate",
    "SHELF_AUTH_SSO_LABEL",
    "SSO button template; must contain `{label}`.",
    "Continue with {label}",
  ),
  signInText("helpText", "SHELF_AUTH_HELP_TEXT", "Help text under the form.", "Ask IT for access."),
  signInText("footerText", "SHELF_AUTH_FOOTER_TEXT", "Footer text on the card.", "Acme Inc."),
] as const;

export const BRANDING_ROWS = [
  {
    key: "branding.name",
    schema: text,
    description: "The portal's name in the sidebar and title.",
    example: "Acme Shelf",
    secret: false,
    env: ["SHELF_BRAND_NAME"],
  },
  {
    key: "branding.logoUrl",
    schema: text,
    description: "URL of the sidebar logo.",
    example: "https://example.com/logo.svg",
    secret: false,
    env: ["SHELF_LOGO_URL"],
  },
  ...SIGN_IN_TEXT_ROWS,
  {
    key: "branding.signIn.publicLink.href",
    schema: text,
    description:
      "A link under the sign-in form to public content: an `https:` URL or a same-origin path.",
    example: "/_/demo/",
    secret: false,
    env: ["SHELF_AUTH_PUBLIC_LINK_URL"],
  },
  {
    key: "branding.signIn.publicLink.label",
    schema: text,
    default: "Browse without an account",
    description: "The public link's text.",
    example: "Browse the demo",
    secret: false,
    env: ["SHELF_AUTH_PUBLIC_LINK_LABEL"],
  },
] as const satisfies readonly ServerSetting[];
