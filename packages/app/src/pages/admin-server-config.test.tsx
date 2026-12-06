import { SERVER_SETTINGS, effectiveSettings } from "@storyshelf/core/config";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { ConfigurationCard, groupSettings } from "./admin-server-config.tsx";

const SENTINEL = "sentinel-secret-value-9f3a";

/** Every secret row set in the environment (and its `_FILE` variant) to a recognisable value. */
function secretEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const row of SERVER_SETTINGS)
    if (row.secret) for (const name of row.env) env[name] = SENTINEL;
  return env;
}

async function render(node: unknown): Promise<string> {
  const app = new Hono();
  app.get("/", (c) => c.html((node ?? "") as never));
  return await (await app.request("/")).text();
}

async function html(all: boolean, env: Record<string, string>, file = {}): Promise<string> {
  const config = { location: "/x/storyshelf.server.jsonc", settings: effectiveSettings(file, env) };
  return await render(ConfigurationCard({ config, all }));
}

describe("ConfigurationCard", () => {
  it("never renders a secret's value, length or prefix, in any group", async () => {
    const out = await html(true, secretEnv());
    expect(out).not.toContain(SENTINEL);
    expect(out).not.toContain(SENTINEL.slice(0, 6));
    expect(out).toContain("set");
  });

  it("shows a set secret as set and an unset one as absent", async () => {
    const secret = SERVER_SETTINGS.find((row) => row.secret && row.env.length > 0);
    const name = secret?.env[0] ?? "";
    const set = await html(true, { [name]: SENTINEL });
    expect(set).toContain(">Set<");
    const unset = await html(true, {});
    expect(unset).not.toContain(">Set<");
  });

  it("shows the source: file, env with its variable, or default", async () => {
    const out = await html(
      false,
      { SHELF_DATA_DIR: "/srv" },
      { publicBaseUrl: "https://a.example" },
    );
    expect(out).toContain(">File<");
    expect(out).toContain("Env SHELF_DATA_DIR");
    expect(out).toContain(">Default<");
  });

  it("shows only the top groups until all settings are asked for", () => {
    const settings = effectiveSettings({}, {});
    const top = groupSettings(settings, false).map((group) => group.id);
    const all = groupSettings(settings, true).map((group) => group.id);
    expect(all.length).toBeGreaterThan(top.length);
    expect(top).not.toContain("auth");
  });

  it("names the file, or says there is none", async () => {
    expect(await html(false, {})).toContain("/x/storyshelf.server.jsonc");
    const config = { location: null, settings: effectiveSettings({}, {}) };
    expect(await render(ConfigurationCard({ config, all: false }))).toContain("No config file");
  });
});

describe("docs links", () => {
  it("links a secret to the reference's one secrets section and a setting to its own heading", async () => {
    const secretRow = SERVER_SETTINGS.find((row) => row.secret && row.env.length > 0);
    const out = await html(true, { [secretRow?.env[0] ?? ""]: SENTINEL });
    expect(out).toContain("#secrets-in-the-environment");
    expect(out).toContain("config-reference/#publicbaseurl");
  });
});
