import { describe, expect, it } from "vitest";
import { displayValue, effectiveSettings, type EffectiveSetting } from "./effective.ts";
import { fileValue } from "./file-sources.ts";
import { SERVER_SETTINGS } from "./registry.ts";

const SENTINEL = "sentinel-value-7c1f";

function lineOf(lines: readonly EffectiveSetting[], key: string): EffectiveSetting | undefined {
  return lines.find((line) => line.key === key);
}

describe("effectiveSettings", () => {
  it("lists every setting once with no file and no environment, from its default", () => {
    const lines = effectiveSettings({}, {});
    expect(lines.map((line) => line.key)).toEqual(SERVER_SETTINGS.map((setting) => setting.key));
    expect(lineOf(lines, "auth.mode")).toEqual({
      key: "auth.mode",
      source: "default",
      display: '"password"',
      secret: false,
    });
    expect(lineOf(lines, "publicBaseUrl")?.display).toBe("unset");
    expect(lineOf(lines, "secret")).toMatchObject({ source: "default", display: "unset" });
  });

  it("names each value's source: file, env or default", () => {
    const lines = effectiveSettings(
      { capture: { concurrency: 3 } },
      { SHELF_PURGE_TTL_DAYS: "30" },
    );
    expect(lineOf(lines, "capture.concurrency")).toMatchObject({ source: "file", display: "3" });
    expect(lineOf(lines, "retention.purgeTtlDays")).toMatchObject({
      source: "env",
      display: '"30"',
      envName: "SHELF_PURGE_TTL_DAYS",
    });
    expect(lineOf(lines, "retention.branchTtlDays")).toMatchObject({
      source: "default",
      display: "30",
    });
  });

  it("shows a secret only as set or unset, also through its _FILE variant", () => {
    const lines = effectiveSettings(
      {},
      { SHELF_SECRET: SENTINEL, SHELF_ADMIN_PASSWORD_FILE: "/run/secrets/admin" },
    );
    expect(lineOf(lines, "secret")).toMatchObject({ source: "env", display: "set", secret: true });
    expect(lineOf(lines, "previousSecret")).toMatchObject({ display: "unset", secret: true });
    expect(JSON.stringify(lines)).not.toContain(SENTINEL);
  });

  it("shows any URL as its origin only, from the file or the environment", () => {
    const lines = effectiveSettings(
      { branding: { logoUrl: `https://cdn.example.com/${SENTINEL}/logo.svg?v=${SENTINEL}` } },
      { SHELF_PUBLIC_BASE_URL: `https://shelf.example.com/${SENTINEL}` },
    );
    expect(lineOf(lines, "branding.logoUrl")?.display).toBe("https://cdn.example.com");
    expect(lineOf(lines, "publicBaseUrl")?.display).toBe("https://shelf.example.com");
    expect(JSON.stringify(lines)).not.toContain(SENTINEL);
  });

  it("shows a remote browser list from the file per item, its secrets from the environment", () => {
    const lines = effectiveSettings(
      { remoteBrowsers: [{ kind: "remote", name: "grid" }] },
      { SHELF_REMOTE_BROWSER_ENDPOINT: `wss://${SENTINEL}.example.com` },
    );
    expect(lineOf(lines, "remoteBrowsers[0].name")).toMatchObject({
      source: "file",
      display: '"grid"',
    });
    expect(lineOf(lines, "remoteBrowsers[0].sessions")).toMatchObject({
      source: "default",
      display: "1",
    });
    expect(lineOf(lines, "remoteBrowsers[].endpoint")).toMatchObject({
      source: "env",
      display: "set",
    });
    expect(JSON.stringify(lines)).not.toContain(SENTINEL);
  });
});

describe("displayValue", () => {
  it("redacts every string inside a value", () => {
    expect(displayValue(["a", "https://u:p@x.example.com/path"])).toBe(
      '["a", https://x.example.com]',
    );
    expect(displayValue({ name: "n", n: 2, off: null })).toBe('{ name: "n", n: 2, off: null }');
    expect(displayValue("-----BEGIN-----\nabc\n-----END-----")).toBe("(3 lines)");
    expect(displayValue(false)).toBe("false");
    expect(displayValue(fileValue({}, "absent"))).toBe("unset");
  });
});
