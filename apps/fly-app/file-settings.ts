/**
 * The Fly demo's view of `storyshelf.server.jsonc` (ADR 0056, #1088). `storyshelf-server` finds the
 * file (`fly.toml` `[[files]]` puts it at `/app/config/storyshelf.server.jsonc`), validates it and
 * refuses a setting the environment also sets, before it calls the demo's factory with it. Every
 * non-secret setting comes from here; the environment keeps only the secrets, the platform's values
 * and the break-glass switches, as in the official image (`apps/server-image`).
 *
 * The mappers follow `apps/server-image/settings.ts` and `core-env.ts`. They are copied, not
 * imported: the demo's Docker build prunes the workspace to `fly-app` and its packages, so another
 * app's files are not there. This file goes with the rest of `apps/fly-app` once the demo runs the
 * official image.
 */
import type { ShelfOptions } from "@storyshelf/core/config";
import {
  FILE_SETTINGS,
  fileValue,
  OPERATOR_SETTINGS,
  serverSetting,
  type AiSettings,
  type AuthUiConfig,
  type ServerConfigFile,
  type ShelfConfig,
  type UIConfig,
} from "@storyshelf/core/config";

type Env = Readonly<Record<string, string | undefined>>;

/** The sign-in page's text. */
interface SignInFile extends Omit<AuthUiConfig, "publicLink"> {
  publicLink?: { href?: string; label?: string };
}

/** The keys the demo reads itself; the rest reach core's readers through {@link coreEnv}. */
export interface DemoFile {
  publicBaseUrl?: string;
  dataDir?: string;
  trustProxy?: number | "fly" | string[] | false;
  outbound?: { allowHosts?: string[]; allowHttp?: boolean };
  storage?: { kind?: string; bucket?: string };
  auth?: { admin?: { email?: string }; readOnlyAccounts?: string[] };
  branding?: { name?: string; logoUrl?: string; signIn?: SignInFile };
  imageEngine?: { kind?: "pngjs" | "sharp"; diffWorkers?: number };
  capture?: {
    concurrency?: number;
    navigationTimeoutMs?: number;
    recycleBrowserEvery?: number;
    reusePages?: boolean;
  };
}

/** The validated file as the demo reads it (the loader has checked every key already). */
export function demoFile(file: ServerConfigFile): DemoFile {
  return file;
}

/** The data directory: `dataDir`, default `/data` (the demo's volume). */
export function dataDirOf(file: DemoFile): string {
  return file.dataDir ?? "/data";
}

/** The local admin's email: `auth.admin.email`, else the registry's default. */
export function adminEmailOf(file: DemoFile): string {
  return file.auth?.admin?.email ?? serverSetting("auth.admin.email").default;
}

/**
 * `trustProxy`, or `fly` on Fly (the platform sets `FLY_APP_NAME`) when the file leaves it out, so
 * rate limits key on `Fly-Client-IP` and not the proxy (#911). `false` opts out, on Fly too.
 */
export function trustProxyFrom(file: DemoFile, env: Env): ShelfConfig["trustProxy"] {
  const declared = file.trustProxy;
  if (declared === undefined) return env["FLY_APP_NAME"] ? "fly" : undefined;
  return declared === false ? undefined : declared;
}

/** The sign-in page's text, or undefined while none is set; the public link takes its default label. */
function authUiFrom(file: DemoFile): AuthUiConfig | undefined {
  const { publicLink, ...text } = file.branding?.signIn ?? {};
  const out: AuthUiConfig = { ...text };
  if (publicLink?.href !== undefined) {
    out.publicLink = {
      href: publicLink.href,
      label: publicLink.label ?? serverSetting("branding.signIn.publicLink.label").default,
    };
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

/** The portal's brand (`branding.name`, `branding.logoUrl`) and sign-in text; undefined while none is set. */
export function uiFrom(file: DemoFile): UIConfig | undefined {
  const { name, logoUrl: logo } = file.branding ?? {};
  const auth = authUiFrom(file);
  if (name === undefined && logo === undefined && auth === undefined) return undefined;
  return {
    ...(name === undefined ? {} : { name }),
    ...(logo === undefined ? {} : { logo }),
    ...(auth === undefined ? {} : { auth }),
  };
}

/** Set `value` at the dot path `path` of `target`, making the objects on the way. */
function setAt(target: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split(".");
  const last = segments.pop() ?? path;
  let node = target;
  for (const segment of segments) {
    node[segment] = { ...(node[segment] as Record<string, unknown> | undefined) };
    node = node[segment] as Record<string, unknown>;
  }
  node[last] = value;
}

/** The operator settings of `section` the file sets, at their options' paths. */
function operatorOptions(
  file: ServerConfigFile,
  section: "config" | "ai",
): Record<string, unknown> {
  const options: Record<string, unknown> = {};
  for (const setting of OPERATOR_SETTINGS) {
    const value = fileValue(file, setting.key);
    if ((setting.section ?? "config") === section && value !== undefined) {
      setAt(options, setting.option, value);
    }
  }
  return options;
}

/** The `ShelfConfig` limits (retention, uploads, `serverTiming`, …) and the outbound allow-list the file sets. */
export function operatorConfigFrom(file: ServerConfigFile): ShelfConfig {
  const config = operatorOptions(file, "config") as ShelfConfig;
  const { outbound } = demoFile(file);
  const updateCheck = fileValue(file, "updateCheck.enabled");
  return {
    ...config,
    ...(outbound === undefined ? {} : { outbound }),
    ...(typeof updateCheck === "boolean" ? { updateCheck } : {}),
  };
}

/** The AI settings (`ai.model`, `ai.dailyTokens`, `ai.callsPerProjectPerHour`) the file sets. */
export function aiSettingsFrom(file: ServerConfigFile): AiSettings {
  return operatorOptions(file, "ai");
}

/** The runner's `capture.*` options the file sets. */
export function runnerOptionsFrom(file: DemoFile): NonNullable<DemoFile["capture"]> {
  // A JSON file holds no `undefined`, so every key the file sets is a value.
  return { ...file.capture };
}

/** `testing.images` and `testing.compare` from `imageEngine` (the engine and the diff workers; 0 is kept). */
export function imageOptionsFrom(
  file: DemoFile,
): Pick<NonNullable<ShelfOptions["testing"]>, "images" | "compare"> {
  const { kind, diffWorkers } = file.imageEngine ?? {};
  return {
    ...(kind === undefined ? {} : { images: { engine: kind } }),
    ...(diffWorkers === undefined ? {} : { compare: { threads: diffWorkers } }),
  };
}

/** The key prefixes whose settings core reads by their environment names. */
const CORE_READ_PREFIXES = ["notifications.", "integrations.", "design.", "git.", "observability."];

/** A file value as the text its reader parses: lists comma-separated, the rest as written. */
function envText(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => envText(item)).join(",");
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * `env` plus, for every setting under {@link CORE_READ_PREFIXES} that the file sets, its value under
 * the name core's readers (`gitFromEnv`, `smtpPresetFromEnv`, …) take it by. The environment cannot
 * hold those names itself (`refuseRemovedSettings`), so nothing is overridden, and nothing is
 * written to `process.env`.
 */
export function coreEnv(file: ServerConfigFile, env: Env): Env {
  const fromFile: Record<string, string> = {};
  for (const setting of FILE_SETTINGS) {
    const name = setting.env.at(0);
    const value = fileValue(file, setting.key);
    const read = CORE_READ_PREFIXES.some((prefix) => setting.key.startsWith(prefix));
    if (read && name !== undefined && value !== undefined) fromFile[name] = envText(value);
  }
  return { ...env, ...fromFile };
}

/** The marker of a value the owner still has to fill in `storyshelf.server.jsonc`. */
export const PLACEHOLDER = "REPLACE-ME";

/** The key paths of every string in `value` that still holds {@link PLACEHOLDER}. */
function placeholdersIn(value: unknown, path: string): string[] {
  if (typeof value === "string") return value.includes(PLACEHOLDER) ? [path] : [];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    placeholdersIn(item, path === "" ? key : `${path}.${key}`),
  );
}

/**
 * Refuses boot while the file holds a placeholder (#1088), naming each key path and never a value,
 * so a release can neither open the wrong bucket nor create an admin under a made-up email.
 */
export function refusePlaceholders(file: ServerConfigFile): void {
  const keys = placeholdersIn(file, "");
  if (keys.length > 0) {
    throw new Error(
      `storyshelf.server.jsonc still holds ${PLACEHOLDER} at ${keys.join(", ")}; set the real value, then deploy again`,
    );
  }
}

/**
 * Refuses an `auth.admin.email` that is also a read-only account (#1088). The boot's
 * `ensurePasswordAdmin` keeps an existing user's role and only sets its password, so that would hand
 * the admin password to the published demo account without making it an admin.
 */
export function refuseAdminAsReadOnly(file: DemoFile): void {
  const admin = adminEmailOf(file).trim().toLowerCase();
  const readOnly = (file.auth?.readOnlyAccounts ?? []).map((email) => email.trim().toLowerCase());
  if (readOnly.includes(admin)) {
    throw new Error(
      "auth.admin.email is also listed in auth.readOnlyAccounts; give the admin its own email",
    );
  }
}
