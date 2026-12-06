import { describe, expect, it } from "vitest";
import { ServerConfigError } from "./file-errors.ts";
import { parseServerConfigText } from "./file-parse.ts";
import { fileValue } from "./file-sources.ts";
import { validateServerConfig } from "./file-validate.ts";
import { REGISTRY_ENV_NAMES, serverSetting } from "./registry.ts";

describe("updateCheck.enabled (#1525)", () => {
  it("is a file-only setting: the environment never names it", () => {
    expect(serverSetting("updateCheck.enabled").env).toEqual([]);
    expect(REGISTRY_ENV_NAMES).not.toContain("SHELF_UPDATE_CHECK");
  });

  it("loads from a config file", () => {
    const text = `{ // an air-gapped install\n  "updateCheck": { "enabled": false }\n}`;
    const file = validateServerConfig(parseServerConfigText(text, "storyshelf.server.jsonc"), "x");
    expect(fileValue(file, "updateCheck.enabled")).toBe(false);
  });

  it("refuses a value that is not a boolean", () => {
    expect(() => validateServerConfig({ updateCheck: { enabled: "no" } }, "x")).toThrow(
      ServerConfigError,
    );
  });
});
