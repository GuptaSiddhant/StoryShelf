import { describe, expect, it } from "vitest";
import {
  OPERATOR_SETTINGS,
  parseByteSize,
  parseViewports,
  resolveAiSettings,
  resolveOperatorConfig,
} from "./config.ts";

const named = (name: string) => OPERATOR_SETTINGS.find((setting) => setting.name === name);

/** [setting, valid text, parsed option value] */
const VALID: [string, string, unknown][] = [
  ["SHELF_PURGE_TTL_DAYS", "30", { purgeTtlDays: 30 }],
  ["SHELF_BRANCH_TTL_DAYS", "14", { branchTtlDays: 14 }],
  ["SHELF_INSIGHTS_TTL_DAYS", "90", { insightsTtlDays: 90 }],
  ["SHELF_AI_USAGE_TTL_DAYS", "400", { aiUsageTtlDays: 400 }],
  ["SHELF_EXPIRED_AUTH_TTL_DAYS", "7", { expiredAuthTtlDays: 7 }],
  ["SHELF_MAX_UPLOAD_BYTES", "500MB", { maxUploadBytes: 500_000_000 }],
  ["SHELF_MAX_UNZIPPED_BYTES", "4GiB", { maxUnzippedBytes: 4 * 1024 ** 3 }],
  ["SHELF_MAX_ZIP_ENTRIES", "100000", { maxZipEntries: 100_000 }],
  ["SHELF_SUPERSEDE_ON_CREATE", "true", { supersedeOnCreate: true }],
  ["SHELF_SUPERSEDE_ON_CREATE", "false", { supersedeOnCreate: false }],
  ["SHELF_CAPTURE_ASSET_CACHE_SECONDS", "0", { captureAssets: { cacheMaxAgeSeconds: 0 } }],
  ["SHELF_CAPTURE_ASSET_CACHE_SECONDS", "60", { captureAssets: { cacheMaxAgeSeconds: 60 } }],
  ["SHELF_SERVER_TIMING", "true", { serverTiming: true }],
  ["SHELF_SERVER_TIMING", "false", { serverTiming: false }],
  ["SHELF_UPDATE_CHECK", "false", { updateCheck: false }],
  [
    "SHELF_DEFAULT_VIEWPORTS",
    "desktop:1280x800, mobile:375x667",
    {
      viewports: [
        { name: "desktop", width: 1280, height: 800 },
        { name: "mobile", width: 375, height: 667 },
      ],
    },
  ],
];

const INVALID: [string, string][] = [
  ["SHELF_PURGE_TTL_DAYS", "0"],
  ["SHELF_PURGE_TTL_DAYS", "off"],
  ["SHELF_PURGE_TTL_DAYS", "7d"],
  ["SHELF_BRANCH_TTL_DAYS", "-1"],
  ["SHELF_INSIGHTS_TTL_DAYS", "1.5"],
  ["SHELF_AI_USAGE_TTL_DAYS", "soon"],
  ["SHELF_EXPIRED_AUTH_TTL_DAYS", "0"],
  ["SHELF_MAX_UPLOAD_BYTES", "0"],
  ["SHELF_MAX_UPLOAD_BYTES", "5 parsecs"],
  ["SHELF_MAX_UNZIPPED_BYTES", "-5MB"],
  ["SHELF_MAX_ZIP_ENTRIES", "many"],
  ["SHELF_SUPERSEDE_ON_CREATE", "yes"],
  ["SHELF_CAPTURE_ASSET_CACHE_SECONDS", "3601"],
  ["SHELF_CAPTURE_ASSET_CACHE_SECONDS", "-1"],
  ["SHELF_SERVER_TIMING", "1"],
  ["SHELF_SERVER_TIMING", "yes"],
  ["SHELF_DEFAULT_VIEWPORTS", "desktop"],
  ["SHELF_DEFAULT_VIEWPORTS", "a:1x1,a:2x2"],
  ["SHELF_DEFAULT_VIEWPORTS", "a:0x10"],
];

describe("operator settings (#1529)", () => {
  it("has a row with docs text and an example for every setting, each example valid", () => {
    expect(OPERATOR_SETTINGS.length).toBe(16);
    for (const setting of OPERATOR_SETTINGS) {
      expect(setting.name).toMatch(/^SHELF_[A-Z_]+$/u);
      expect(setting.description.length).toBeGreaterThan(10);
      const resolve = setting.section === "ai" ? resolveAiSettings : resolveOperatorConfig;
      expect(resolve({ [setting.name]: setting.example }).fromEnv).toEqual([setting.name]);
    }
  });

  it.each(VALID)("reads %s=%s", (name, value, expected) => {
    const { config, fromEnv } = resolveOperatorConfig({ [name]: value });
    expect(config).toEqual(expected);
    expect(fromEnv).toEqual([name]);
  });

  it.each([
    "SHELF_BRANCH_TTL_DAYS",
    "SHELF_INSIGHTS_TTL_DAYS",
    "SHELF_AI_USAGE_TTL_DAYS",
    "SHELF_EXPIRED_AUTH_TTL_DAYS",
  ])("reads off as null for %s", (name) => {
    for (const value of ["off", " OFF "]) {
      const option = named(name)?.option ?? "";
      expect(resolveOperatorConfig({ [name]: value }).config).toEqual({ [option]: null });
    }
  });

  it.each(INVALID)("refuses %s=%s, naming the setting and never the value", (name, value) => {
    const run = () => resolveOperatorConfig({ [name]: value });
    expect(run).toThrow(name);
    try {
      run();
    } catch (error) {
      expect((error as Error).message).not.toContain(`=${value}`);
      expect((error as Error).message).not.toContain(`"${value}"`);
    }
  });

  it("treats unset and blank variables as absent", () => {
    const result = resolveOperatorConfig({ SHELF_MAX_ZIP_ENTRIES: "  ", SHELF_PURGE_TTL_DAYS: "" });
    expect(result).toEqual({ config: {}, fromEnv: [], envIgnored: [] });
  });

  it("lets an explicit code option win, even null, and reports the hidden variable", () => {
    const env = {
      SHELF_PURGE_TTL_DAYS: "30",
      SHELF_BRANCH_TTL_DAYS: "14",
      SHELF_MAX_ZIP_ENTRIES: "10",
      SHELF_CAPTURE_ASSET_CACHE_SECONDS: "60",
    };
    const options = { purgeTtlDays: 7, branchTtlDays: null, captureAssets: {} };
    const result = resolveOperatorConfig(env, options);
    expect(result.config).toEqual({
      purgeTtlDays: 7,
      branchTtlDays: null,
      maxZipEntries: 10,
      captureAssets: { cacheMaxAgeSeconds: 60 },
    });
    expect(result.fromEnv).toEqual(["SHELF_MAX_ZIP_ENTRIES", "SHELF_CAPTURE_ASSET_CACHE_SECONDS"]);
    expect(result.envIgnored).toEqual(["SHELF_PURGE_TTL_DAYS", "SHELF_BRANCH_TTL_DAYS"]);
    // the caller's options are never mutated
    expect(options.captureAssets).toEqual({});
  });

  it("validates a variable even when code options hide it", () => {
    expect(() =>
      resolveOperatorConfig({ SHELF_PURGE_TTL_DAYS: "nope" }, { purgeTtlDays: 7 }),
    ).toThrow("SHELF_PURGE_TTL_DAYS");
  });

  it("keeps the other options of a nested object a code option set", () => {
    const result = resolveOperatorConfig(
      { SHELF_CAPTURE_ASSET_CACHE_SECONDS: "5" },
      { secret: "s" },
    );
    expect(result.config).toEqual({ secret: "s", captureAssets: { cacheMaxAgeSeconds: 5 } });
  });
});

describe("parseByteSize", () => {
  it.each([
    ["1048576", 1_048_576],
    ["500MB", 500_000_000],
    ["500mb", 500_000_000],
    ["2 GiB", 2 * 1024 ** 3],
    ["1.5GB", 1_500_000_000],
    ["64KiB", 65_536],
    ["10b", 10],
  ])("reads %s", (raw, bytes) => {
    expect(parseByteSize("X", raw)).toBe(bytes);
  });

  it.each(["", "MB", "0", "0GB", "12XB", "1e3", "99999999999999999999TB"])("refuses %s", (raw) => {
    expect(() => parseByteSize("X", raw)).toThrow("X must be");
  });
});

describe("parseViewports", () => {
  it("reads one entry", () => {
    expect(parseViewports("X", "tablet:768x1024")).toEqual([
      { name: "tablet", width: 768, height: 1024 },
    ]);
  });

  it.each(["", "a", "a:10", "a:10x", ":10x10", "a:10x10,", "a:1x1,b"])("refuses %j", (raw) => {
    expect(() => parseViewports("X", raw)).toThrow("X must be");
  });
});

describe("AI settings (#1548)", () => {
  it("reads each SHELF_AI_* setting into its option", () => {
    const result = resolveAiSettings({
      SHELF_AI_MODEL: "claude-sonnet-5-5",
      SHELF_AI_DAILY_TOKENS: "250000",
      SHELF_AI_CALLS_PER_PROJECT_PER_HOUR: "9",
    });
    expect(result.settings).toEqual({
      model: "claude-sonnet-5-5",
      dailyTokens: 250_000,
      callsPerProjectPerHour: 9,
    });
    expect(result.fromEnv).toEqual([
      "SHELF_AI_MODEL",
      "SHELF_AI_DAILY_TOKENS",
      "SHELF_AI_CALLS_PER_PROJECT_PER_HOUR",
    ]);
  });

  it("leaves everything unset when nothing is set, and ignores the operator settings", () => {
    expect(resolveAiSettings({ SHELF_PURGE_TTL_DAYS: "7", SHELF_AI_MODEL: " " })).toEqual({
      settings: {},
      fromEnv: [],
      envIgnored: [],
    });
  });

  it("keeps the AI rows out of the ShelfConfig", () => {
    const result = resolveOperatorConfig({ SHELF_AI_MODEL: "claude-haiku-5-5" });
    expect(result).toEqual({ config: {}, fromEnv: [], envIgnored: [] });
  });

  it("lets code options win and reports the hidden variable", () => {
    const options = { model: "from-code" };
    const result = resolveAiSettings(
      { SHELF_AI_MODEL: "from-env", SHELF_AI_DAILY_TOKENS: "10" },
      options,
    );
    expect(result.settings).toEqual({ model: "from-code", dailyTokens: 10 });
    expect(result.envIgnored).toEqual(["SHELF_AI_MODEL"]);
    expect(options).toEqual({ model: "from-code" });
  });

  it.each([
    ["SHELF_AI_MODEL", "two words"],
    ["SHELF_AI_MODEL", "bad;model"],
    ["SHELF_AI_DAILY_TOKENS", "0"],
    ["SHELF_AI_DAILY_TOKENS", "lots"],
    ["SHELF_AI_CALLS_PER_PROJECT_PER_HOUR", "-3"],
    ["SHELF_AI_CALLS_PER_PROJECT_PER_HOUR", "1.5"],
  ])("refuses %s=%s, naming the setting and never the value", (name, value) => {
    const run = () => resolveAiSettings({ [name]: value });
    expect(run).toThrow(name);
    expect(run).not.toThrow(value);
  });
});
