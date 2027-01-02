import { describe, expect, it } from "vitest";
import { serverConfigView } from "./server-config-view.ts";

describe("serverConfigView", () => {
  it("reads the env it is given, not process.env", () => {
    const view = serverConfigView({ origin: "none", file: {} }, { SHELF_DATA_DIR: "/injected" });
    const row = view.settings.find((setting) => setting.key === "dataDir");
    expect(row).toMatchObject({ source: "env", envName: "SHELF_DATA_DIR" });
    expect(view.location).toBeNull();
  });

  it("names the file's location", () => {
    const view = serverConfigView({ origin: "project", location: "/p/x.jsonc", file: {} }, {});
    expect(view.location).toBe("/p/x.jsonc");
  });
});

describe("names outside the registry", () => {
  it("shows nothing for an old variable name, and nothing for a name that is not in the registry", () => {
    const view = serverConfigView(
      { origin: "none", file: {} },
      { DATA_DIR: "/old", PUBLIC_BASE_URL: "https://old.example.com", SHELF_NOT_A_SETTING: "x" },
    );
    const dataDir = view.settings.find((setting) => setting.key === "dataDir");
    expect(dataDir).toMatchObject({ source: "default" });
    expect(JSON.stringify(view)).not.toMatch(
      /\/old|old\.example\.com|SHELF_NOT_A_SETTING|DATA_DIR\b/u,
    );
  });
});
