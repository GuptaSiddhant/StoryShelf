import { isRemoteBrowser, scrubConnection, type RemoteBrowser } from "@storyshelf/runner/remote";
import { describe, expect, it } from "vitest";
import { browsersFrom } from "./browsers.ts";
import { BootRefusal, type ImageFile, type RemoteEntry } from "./file.ts";

const ENDPOINT = "wss://farm.example/ws?key=endpoint-key-9f3a";
const TOKEN = "token-value-77c1";
const SECRET = "s".repeat(32);
const SECRETS = { SHELF_REMOTE_BROWSER_ENDPOINT: ENDPOINT, SHELF_REMOTE_BROWSER_TOKEN: TOKEN };
const AZURE = {
  PLAYWRIGHT_SERVICE_URL: "wss://x.example/browsers",
  PLAYWRIGHT_SERVICE_ACCESS_TOKEN: "t",
};
const LOOPBACK: RemoteEntry = { kind: "remote", protocol: "playwright", reach: "loopback" };

const fileWith = (...entries: RemoteEntry[]): ImageFile => ({ remoteBrowsers: entries });

/** The browsers' target names. */
function names(list: ReturnType<typeof browsersFrom>): string[] {
  return list.map((entry) => (typeof entry === "string" ? entry : entry.name));
}

/** The one remote browser of `file`. */
function remoteOf(file: ImageFile, env: Record<string, string> = SECRETS): RemoteBrowser {
  const [, remote] = browsersFrom(file, env);
  return remote as RemoteBrowser;
}

/** The refusal's message, which must never carry a secret value. */
function refusal(file: ImageFile, env: Record<string, string> = SECRETS): string {
  try {
    browsersFrom(file, env);
  } catch (error) {
    expect(error).toBeInstanceOf(BootRefusal);
    const { message } = error as Error;
    for (const secret of [ENDPOINT, "endpoint-key-9f3a", "farm.example", TOKEN, SECRET]) {
      expect(message).not.toContain(secret);
    }
    return message;
  }
  throw new Error("expected a BootRefusal");
}

describe("browsersFrom", () => {
  it("is the bundled Chromium only by default", () => {
    expect(browsersFrom({}, {})).toEqual(["chromium"]);
  });

  it("declares playwright over loopback, with chromium and one session by default", () => {
    const remote = remoteOf(fileWith(LOOPBACK));
    expect(isRemoteBrowser(remote)).toBe(true);
    expect(remote).toMatchObject({
      name: "remote",
      engines: ["chromium"],
      protocol: "playwright",
      reach: "loopback",
      sessions: 1,
      maxConnections: undefined,
      connect: { endpoint: ENDPOINT, headers: { authorization: `Bearer ${TOKEN}` } },
    });
  });

  it("takes a name, engines, sessions and maxConnections, and sends no header without a token", () => {
    const entry: RemoteEntry = {
      ...LOOPBACK,
      name: "grid",
      engines: ["chromium", "firefox"],
      sessions: 8,
      maxConnections: 2,
    };
    const remote = remoteOf(fileWith(entry), { SHELF_REMOTE_BROWSER_ENDPOINT: ENDPOINT });
    expect(remote).toMatchObject({
      name: "grid",
      engines: ["chromium", "firefox"],
      sessions: 8,
      maxConnections: 2,
    });
    expect((remote.connect as { headers?: unknown }).headers).toBeUndefined();
  });

  it("needs SHELF_SECRET and publicBaseUrl for reach url", () => {
    const url: RemoteEntry = { ...LOOPBACK, reach: "url" };
    expect(refusal(fileWith(url))).toBe(
      "remoteBrowsers[0].reach url needs SHELF_SECRET: it signs the Storybook URL the remote browser opens",
    );
    expect(refusal(fileWith(url), { ...SECRETS, SHELF_SECRET: SECRET })).toContain(
      "needs publicBaseUrl",
    );
    const file = { ...fileWith(url), publicBaseUrl: "https://shelf.example" };
    expect(remoteOf(file, { ...SECRETS, SHELF_SECRET: SECRET }).reach).toBe("url");
  });

  it("refuses what the runner cannot serve, naming the key", () => {
    expect(refusal(fileWith({ kind: "remote", reach: "loopback" }))).toContain(
      "remoteBrowsers[0].protocol is required",
    );
    expect(refusal(fileWith({ kind: "remote", protocol: "cdp" }))).toContain(
      "remoteBrowsers[0].reach is required",
    );
    expect(refusal(fileWith({ ...LOOPBACK, protocol: "cdp" }))).toContain(
      "reach loopback needs protocol playwright",
    );
    const cdp: RemoteEntry = {
      kind: "remote",
      protocol: "cdp",
      reach: "url",
      engines: ["firefox"],
    };
    const urlEnv = { ...SECRETS, SHELF_SECRET: SECRET };
    expect(refusal({ ...fileWith(cdp), publicBaseUrl: "https://s.example" }, urlEnv)).toContain(
      "the cdp protocol drives chromium or chrome only",
    );
    expect(refusal(fileWith({ ...LOOPBACK, engines: ["chromium", "chromium"] }))).toContain(
      "lists an engine twice",
    );
    expect(refusal(fileWith(LOOPBACK, LOOPBACK))).toContain("at most one entry of kind remote");
  });

  it("refuses the endpoint secret missing, malformed, or set without an entry", () => {
    expect(refusal(fileWith(LOOPBACK), {})).toBe(
      "remoteBrowsers[0] needs SHELF_REMOTE_BROWSER_ENDPOINT",
    );
    expect(
      refusal(fileWith(LOOPBACK), {
        SHELF_REMOTE_BROWSER_ENDPOINT: "https://farm.example/?key=endpoint-key-9f3a",
      }),
    ).toContain("must be a ws(s):// URL");
    expect(refusal({}, SECRETS)).toContain(
      "SHELF_REMOTE_BROWSER_ENDPOINT is set, but remoteBrowsers has no entry of kind remote",
    );
    expect(refusal({}, { SHELF_REMOTE_BROWSER_TOKEN: TOKEN })).toContain(
      "SHELF_REMOTE_BROWSER_TOKEN is set",
    );
  });

  it("never lets the endpoint or token reach text the runner surfaces", () => {
    const remote = remoteOf(fileWith(LOOPBACK));
    const connection = remote.connect as { endpoint: string; headers: Record<string, string> };
    const text = scrubConnection(
      `connect ECONNREFUSED ${ENDPOINT} with Authorization: Bearer ${TOKEN}`,
      connection,
    );
    for (const secret of [ENDPOINT, "endpoint-key-9f3a", "farm.example", TOKEN])
      expect(text).not.toContain(secret);
  });

  it("adds chromium@azure from its variables, after the generic remote, and refuses the azure name beside it", () => {
    expect(names(browsersFrom({}, AZURE))).toEqual(["chromium", "azure"]);
    expect(names(browsersFrom(fileWith(LOOPBACK), { ...SECRETS, ...AZURE }))).toEqual([
      "chromium",
      "remote",
      "azure",
    ]);
    expect(refusal(fileWith({ ...LOOPBACK, name: "azure" }), { ...SECRETS, ...AZURE })).toContain(
      "must not be azure",
    );
    expect(remoteOf(fileWith({ ...LOOPBACK, name: "azure" })).name).toBe("azure");
  });

  it("takes an azure-playwright entry's engines, and refuses it without the variables or with remote-only keys", () => {
    const [, azure] = browsersFrom(
      fileWith({ kind: "azure-playwright", engines: ["chromium", "firefox"] }),
      AZURE,
    );
    expect((azure as RemoteBrowser).engines).toEqual(["chromium", "firefox"]);
    expect(refusal(fileWith({ kind: "azure-playwright" }), {})).toContain(
      "needs PLAYWRIGHT_SERVICE_URL",
    );
    expect(refusal(fileWith({ kind: "azure-playwright", sessions: 2 }), AZURE)).toContain(
      "remoteBrowsers[0].sessions applies to kind remote only",
    );
  });

  it("refuses an Azure endpoint that is no URL, naming the variable and not its value", () => {
    const env = { ...AZURE, PLAYWRIGHT_SERVICE_URL: "not a url key-7c1e" };
    const text = refusal({}, env);
    expect(text).toBe("PLAYWRIGHT_SERVICE_URL does not describe an Azure Playwright Workspace");
    expect(text).not.toContain("key-7c1e");
  });

  it("collapses an invalid remote() into a refusal that names only the key", () => {
    // The loader refuses sessions 0 first; past it, remote() would, quoting what it was given.
    expect(refusal(fileWith({ ...LOOPBACK, sessions: 0 }))).toBe(
      "remoteBrowsers[0] does not describe a valid remote browser",
    );
  });
});
