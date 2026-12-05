/**
 * The image's capture browsers from the config file's `remoteBrowsers` list (ADR 0050, ADR 0056): the
 * bundled Chromium, at most one generic `remote` entry, and at most one `azure-playwright` entry. The
 * endpoints and tokens are secrets and stay in the environment (`SHELF_REMOTE_BROWSER_ENDPOINT`,
 * `SHELF_REMOTE_BROWSER_TOKEN`, `PLAYWRIGHT_SERVICE_*`). `protocol` and `reach` are declared, never
 * inferred, and a refusal names the key or the variable, never a value.
 */
import { TARGET_NAME_PATTERN, type BrowserName } from "@storyshelf/core/adapter/capture-runner";
import { envNameOf, serverSetting } from "@storyshelf/core/config";
import {
  azurePlaywright,
  hasSchemeFor,
  remote,
  type RemoteBrowser,
  type RemoteProtocol,
} from "@storyshelf/runner/remote";
import { BootRefusal, nonEmpty, type Env, type ImageFile, type RemoteEntry } from "./file.ts";

/** The target name half `azurePlaywright` takes; a generic remote browser never shares it. */
const AZURE_NAME = "azure";

const ENDPOINT_ENV = envNameOf("remoteBrowsers[].endpoint");
const TOKEN_ENV = envNameOf("remoteBrowsers[].token");

/** The fields only a `remote` entry takes. */
const REMOTE_ONLY = ["protocol", "reach", "name", "sessions", "maxConnections"] as const;

/** Both Azure Playwright Workspace variables are set. */
function azureConfigured(env: Env): boolean {
  return (
    nonEmpty(env["PLAYWRIGHT_SERVICE_URL"]) !== undefined &&
    nonEmpty(env["PLAYWRIGHT_SERVICE_ACCESS_TOKEN"]) !== undefined
  );
}

/** The one entry of `kind`, with its index; a second one refuses (one endpoint variable each). */
function entryOf(
  entries: readonly RemoteEntry[],
  kind: RemoteEntry["kind"],
): { entry: RemoteEntry; at: string } | undefined {
  const indexes = entries.flatMap((entry, index) => (entry.kind === kind ? [index] : []));
  if (indexes.length > 1) {
    throw new BootRefusal(`remoteBrowsers: list at most one entry of kind ${kind}`);
  }
  const [index] = indexes;
  const entry = index === undefined ? undefined : entries[index];
  return index === undefined || entry === undefined
    ? undefined
    : { entry, at: `remoteBrowsers[${index}]` };
}

/** What the declared reach needs: CDP cannot loop back, and a URL needs a secret and an origin. */
function assertReach(file: ImageFile, env: Env, entry: RemoteEntry, at: string): void {
  if (entry.protocol === "cdp" && entry.reach === "loopback") {
    throw new BootRefusal(`${at}.reach loopback needs protocol playwright`);
  }
  if (entry.reach !== "url") return;
  if (nonEmpty(env[envNameOf("secret")]) === undefined) {
    throw new BootRefusal(
      `${at}.reach url needs SHELF_SECRET: it signs the Storybook URL the remote browser opens`,
    );
  }
  if (file.publicBaseUrl === undefined) {
    throw new BootRefusal(
      `${at}.reach url needs publicBaseUrl: the remote browser opens a URL on the confirmed origin`,
    );
  }
}

/** The declared protocol and reach; neither is ever inferred. */
function declared(
  entry: RemoteEntry,
  at: string,
): { protocol: RemoteProtocol; reach: "loopback" | "url" } {
  if (entry.protocol === undefined)
    throw new BootRefusal(`${at}.protocol is required: playwright or cdp`);
  if (entry.reach === undefined) throw new BootRefusal(`${at}.reach is required: loopback or url`);
  return { protocol: entry.protocol, reach: entry.reach };
}

/** The endpoint secret, which can carry a key: only its scheme is checked, and only the variable is named. */
function endpointFor(env: Env, protocol: RemoteProtocol, at: string): string {
  const endpoint = nonEmpty(env[ENDPOINT_ENV]);
  if (endpoint === undefined) throw new BootRefusal(`${at} needs ${ENDPOINT_ENV}`);
  if (!hasSchemeFor(protocol, endpoint)) {
    const schemes = protocol === "cdp" ? "ws(s):// or http(s)://" : "ws(s)://";
    throw new BootRefusal(`${ENDPOINT_ENV} must be a ${schemes} URL`);
  }
  return endpoint;
}

/** The entry's engines (default chromium); CDP drives Chromium only. */
function enginesOf(entry: RemoteEntry, at: string): BrowserName[] {
  const engines = entry.engines ?? ["chromium"];
  if (new Set(engines).size !== engines.length) {
    throw new BootRefusal(`${at}.engines lists an engine twice`);
  }
  if (
    entry.protocol === "cdp" &&
    engines.some((engine) => engine !== "chromium" && engine !== "chrome")
  ) {
    throw new BootRefusal(`${at}.engines: the cdp protocol drives chromium or chrome only`);
  }
  return engines;
}

/** The target name half (default `remote`); never `azure` while a workspace is configured. */
function nameOf(entry: RemoteEntry, env: Env, at: string): string {
  const name = entry.name ?? serverSetting("remoteBrowsers[].name").default;
  if (!TARGET_NAME_PATTERN.test(name))
    throw new BootRefusal(`${at}.name is not a valid target name`);
  if (name === AZURE_NAME && azureConfigured(env)) {
    throw new BootRefusal(`${at}.name must not be azure beside an Azure Playwright Workspace`);
  }
  return name;
}

/** The generic remote browser; `remote()`'s own messages are never forwarded, as one could quote the endpoint. */
function genericRemote(file: ImageFile, env: Env, entry: RemoteEntry, at: string): RemoteBrowser {
  const { protocol, reach } = declared(entry, at);
  assertReach(file, env, entry, at);
  const endpoint = endpointFor(env, protocol, at);
  const token = nonEmpty(env[TOKEN_ENV]);
  const options = {
    name: nameOf(entry, env, at),
    engines: enginesOf(entry, at),
    protocol,
    reach,
    sessions: entry.sessions ?? 1,
    maxConnections: entry.maxConnections,
    connect: {
      endpoint,
      ...(token === undefined ? {} : { headers: { authorization: `Bearer ${token}` } }),
    },
  };
  try {
    return remote(options);
  } catch {
    throw new BootRefusal(`${at} does not describe a valid remote browser`);
  }
}

/** `azurePlaywright()` from its variables; its message could quote the endpoint, so only the variable is named. */
function azureWorkspace(env: Env, engines: BrowserName[]): RemoteBrowser {
  try {
    return azurePlaywright({
      endpoint: env["PLAYWRIGHT_SERVICE_URL"] ?? "",
      token: env["PLAYWRIGHT_SERVICE_ACCESS_TOKEN"] ?? "",
      engines,
    });
  } catch {
    throw new BootRefusal("PLAYWRIGHT_SERVICE_URL does not describe an Azure Playwright Workspace");
  }
}

/** The Azure Playwright Workspace: listed in the file, or implied by its two variables as before. */
function azureRemote(env: Env, found: ReturnType<typeof entryOf>): RemoteBrowser | undefined {
  const field = found && REMOTE_ONLY.find((key) => found.entry[key] !== undefined);
  if (found && field !== undefined) {
    throw new BootRefusal(`${found.at}.${field} applies to kind remote only`);
  }
  if (!azureConfigured(env)) {
    if (found)
      throw new BootRefusal(
        `${found.at} needs PLAYWRIGHT_SERVICE_URL and PLAYWRIGHT_SERVICE_ACCESS_TOKEN`,
      );
    return undefined;
  }
  return azureWorkspace(env, found ? enginesOf(found.entry, found.at) : ["chromium"]);
}

/**
 * The runner's `browsers`: the bundled Chromium, then the generic remote browser, then
 * `chromium@azure`. The remote secrets without their entry refuse, as they would be ignored.
 */
export function browsersFrom(file: ImageFile, env: Env): (BrowserName | RemoteBrowser)[] {
  const entries = file.remoteBrowsers ?? [];
  const generic = entryOf(entries, "remote");
  if (generic === undefined) {
    const stray = [ENDPOINT_ENV, TOKEN_ENV].find((name) => nonEmpty(env[name]) !== undefined);
    if (stray !== undefined)
      throw new BootRefusal(`${stray} is set, but remoteBrowsers has no entry of kind remote`);
  }
  const browsers: (BrowserName | RemoteBrowser)[] = ["chromium"];
  if (generic !== undefined) browsers.push(genericRemote(file, env, generic.entry, generic.at));
  const azure = azureRemote(env, entryOf(entries, "azure-playwright"));
  if (azure !== undefined) browsers.push(azure);
  return browsers;
}
