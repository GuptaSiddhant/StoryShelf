/**
 * The image's view of `storyshelf.server.jsonc` (ADR 0056): the validated file, typed for the keys
 * the image reads itself. The loader (`loadServerConfig`, run by `storyshelf-server` before the
 * factory) has already checked every key against the registry's schemas, so this is a type, not a
 * second validation. Secrets are never in it: they stay in the environment.
 */
import type { ServerConfigFile } from "@storyshelf/core/config";

/** The process environment, or a test's. */
export type Env = Readonly<Record<string, string | undefined>>;

/**
 * A refusal to start because of how the image is configured. Its message names the key path or the
 * variable, never a value, and is the whole report: a stack trace would only point at the bundle.
 */
export class BootRefusal extends Error {
  override readonly name = "BootRefusal";
}

/** An environment value, or undefined when it is unset or empty. */
export function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

/** One `remoteBrowsers` entry. */
export interface RemoteEntry {
  kind: "remote" | "azure-playwright";
  protocol?: "playwright" | "cdp";
  reach?: "loopback" | "url";
  name?: string;
  engines?: ("chromium" | "firefox" | "webkit" | "chrome")[];
  sessions?: number;
  maxConnections?: number;
}

/** The database keys. */
export interface DatabaseFile {
  kind?: "sqlite" | "postgres" | "mysql" | "postgres-rds-iam";
  poolMax?: number;
  ca?: string;
  caFile?: string;
  host?: string;
  user?: string;
  name?: string;
  region?: string;
  port?: number;
}

/** The storage keys. */
export interface StorageFile {
  kind?: "local" | "s3" | "gcs" | "azure";
  bucket?: string;
  account?: string;
  container?: string;
}

/** The sign-in page's text. */
export interface SignInFile {
  title?: string;
  subtitle?: string;
  passwordLabel?: string;
  passwordPlaceholder?: string;
  submitLabel?: string;
  ssoLabelTemplate?: string;
  helpText?: string;
  footerText?: string;
  publicLink?: { href?: string; label?: string };
}

/** The keys the image reads itself; the rest reach core's readers through `core-env.ts`. */
export interface ImageFile {
  publicBaseUrl?: string;
  dataDir?: string;
  trustProxy?: number | "fly" | string[] | false;
  storybookHosting?: { mode?: "trusted" | "sandboxed" | "subdomain"; baseDomain?: string };
  outbound?: { allowHosts?: string[]; allowHttp?: boolean };
  database?: DatabaseFile;
  storage?: StorageFile;
  auth?: {
    mode?: "password" | "none";
    admin?: { email?: string };
    readOnlyAccounts?: string[];
    oidc?: Record<string, unknown>;
  };
  branding?: { name?: string; logoUrl?: string; signIn?: SignInFile };
  capture?: {
    enabled?: boolean;
    concurrency?: number;
    navigationTimeoutMs?: number;
    recycleBrowserEvery?: number;
    reusePages?: boolean;
  };
  imageEngine?: { kind?: "pngjs" | "sharp"; diffWorkers?: number };
  remoteBrowsers?: RemoteEntry[];
  /** Only the sender address; the rest reaches core's email readers through `core-env.ts`. */
  notifications?: { smtp?: { host?: string; from?: string }; ses?: { from?: string } };
}

/** The validated file as the image reads it. */
export function imageFile(file: ServerConfigFile): ImageFile {
  return file;
}

/**
 * The sender address of the email transport the image opens: SMTP's when `notifications.smtp.host`
 * and its `from` are both set (the SMTP preset's own rule), else SES's.
 */
export function emailFromOf(file: ImageFile): string | undefined {
  const { smtp, ses } = file.notifications ?? {};
  return smtp?.host !== undefined && smtp.from !== undefined ? smtp.from : ses?.from;
}

/** The data directory: `dataDir`, default `/data` (the image's volume). */
export function dataDirOf(file: ImageFile): string {
  return file.dataDir ?? "/data";
}
