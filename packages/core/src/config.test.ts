import { describe, expect, it } from "vitest";
import { maxOfflineDaysOf, parseTrustProxy, uiConfigSchema, validateConfig } from "./config.ts";

describe("validateConfig", () => {
  it("accepts the serverTiming opt-in", () => {
    expect(validateConfig({ serverTiming: true }).serverTiming).toBe(true);
  });

  it("leaves serverTiming unset by default", () => {
    expect(validateConfig({}).serverTiming).toBeUndefined();
  });

  it("validates the published compression switch (on unless `false`)", () => {
    expect(validateConfig({}).publishedCompression).toBeUndefined();
    expect(validateConfig({ publishedCompression: true }).publishedCompression).toBe(true);
    expect(validateConfig({ publishedCompression: false }).publishedCompression).toBe(false);
    expect(() => validateConfig({ publishedCompression: "true" })).toThrow("Invalid ShelfConfig");
  });

  it("validates the capture asset cache opt-in: unset, 0 and 1 to 3600 whole seconds", () => {
    expect(validateConfig({}).captureAssets).toBeUndefined();
    expect(validateConfig({ captureAssets: {} }).captureAssets).toEqual({});
    for (const cacheMaxAgeSeconds of [0, 1, 600, 3600]) {
      expect(validateConfig({ captureAssets: { cacheMaxAgeSeconds } }).captureAssets).toEqual({
        cacheMaxAgeSeconds,
      });
    }
    for (const bad of [-1, 3601, 1.5, "60", Number.NaN]) {
      expect(() => validateConfig({ captureAssets: { cacheMaxAgeSeconds: bad } })).toThrow(
        "Invalid ShelfConfig",
      );
    }
    expect(() => validateConfig({ captureAssets: { headers: {} } })).toThrow("Invalid ShelfConfig");
  });

  it("validates offline.maxOfflineDays: a positive whole number of days, default 30", () => {
    expect(maxOfflineDaysOf(validateConfig({}))).toBe(30);
    expect(maxOfflineDaysOf(validateConfig({ offline: { maxOfflineDays: 7 } }))).toBe(7);
    for (const bad of [0, -1, 1.5, 366, "7"]) {
      expect(() => validateConfig({ offline: { maxOfflineDays: bad } })).toThrow(
        "Invalid ShelfConfig",
      );
    }
    expect(() => validateConfig({ offline: { cache: true } })).toThrow("Invalid ShelfConfig");
  });

  it("rejects non-boolean serverTiming", () => {
    expect(() => validateConfig({ serverTiming: "yes" })).toThrow("Invalid ShelfConfig");
  });
});

describe("validateConfig secret rotation", () => {
  it("accepts previousSecret alongside a different secret", () => {
    const config = validateConfig({ secret: "new", previousSecret: "old" });
    expect(config.previousSecret).toBe("old");
  });

  it("accepts migrateCredentialsOnBoot", () => {
    expect(
      validateConfig({ secret: "new", previousSecret: "old", migrateCredentialsOnBoot: true })
        .migrateCredentialsOnBoot,
    ).toBe(true);
  });

  it("rejects previousSecret without secret", () => {
    expect(() => validateConfig({ previousSecret: "old" })).toThrow(
      "previousSecret requires secret",
    );
  });

  it("rejects previousSecret equal to secret", () => {
    expect(() => validateConfig({ secret: "same", previousSecret: "same" })).toThrow("must differ");
  });

  it("does not take an array of previous secrets", () => {
    expect(() => validateConfig({ secret: "new", previousSecret: ["old"] })).toThrow(
      "Invalid ShelfConfig",
    );
  });
});

describe("validateConfig publish limits", () => {
  it("accepts the three limits", () => {
    const config = validateConfig({
      maxInlineUnzipSize: 1024,
      maxZipEntries: 5000,
      maxUnzippedBytes: 1e9,
    });
    expect(config).toMatchObject({
      maxInlineUnzipSize: 1024,
      maxZipEntries: 5000,
      maxUnzippedBytes: 1e9,
    });
  });

  it("accepts 0 inline bytes (every zip becomes a publish job)", () => {
    expect(validateConfig({ maxInlineUnzipSize: 0 }).maxInlineUnzipSize).toBe(0);
  });

  it.each([
    ["maxInlineUnzipSize", -1],
    ["maxInlineUnzipSize", 1.5],
    ["maxZipEntries", 0],
    ["maxUnzippedBytes", 0],
    ["maxUnzippedBytes", "big"],
  ])("rejects %s = %s", (key, value) => {
    expect(() => validateConfig({ [key]: value })).toThrow();
  });
});

describe("trustProxy", () => {
  it("accepts a hop count, a list of IPs and CIDRs, or fly", () => {
    expect(validateConfig({ trustProxy: 1 }).trustProxy).toBe(1);
    expect(validateConfig({ trustProxy: ["10.0.0.0/8", "::1"] }).trustProxy).toEqual([
      "10.0.0.0/8",
      "::1",
    ]);
    expect(validateConfig({ trustProxy: "fly" }).trustProxy).toBe("fly");
  });

  it("refuses zero, an empty list, host names and other strings", () => {
    expect(() => validateConfig({ trustProxy: 0 })).toThrow(/trustProxy/u);
    expect(() => validateConfig({ trustProxy: [] })).toThrow(/trustProxy/u);
    expect(() => validateConfig({ trustProxy: ["proxy.internal"] })).toThrow(/trustProxy/u);
    expect(() => validateConfig({ trustProxy: "true" })).toThrow(/trustProxy/u);
  });

  it("maps TRUST_PROXY values", () => {
    expect(parseTrustProxy()).toBeUndefined();
    expect(parseTrustProxy(" ")).toBeUndefined();
    expect(parseTrustProxy("false")).toBeUndefined();
    expect(parseTrustProxy("0")).toBeUndefined();
    expect(parseTrustProxy("fly")).toBe("fly");
    expect(parseTrustProxy("2")).toBe(2);
    expect(parseTrustProxy("10.0.0.0/16, 2001:db8::/32,")).toEqual([
      "10.0.0.0/16",
      "2001:db8::/32",
    ]);
  });
});

const parsesAsPublicLink = (href: string): boolean =>
  uiConfigSchema.safeParse({ auth: { publicLink: { href, label: "Browse" } } }).success;

describe("ui.auth.publicLink", () => {
  it("accepts an https URL or a path on this server", () => {
    expect(parsesAsPublicLink("https://storyshelf.fly.dev/_/demo/")).toBe(true);
    expect(parsesAsPublicLink("/_/demo-design-system/")).toBe(true);
  });

  it("refuses anything that could run script or leave for another scheme or host", () => {
    for (const href of [
      "javascript:alert(1)",
      "data:text/html,x",
      "http://example.com/",
      "//evil.example/",
      "",
      "/a b",
    ]) {
      expect(parsesAsPublicLink(href), href).toBe(false);
    }
  });

  it("needs a label", () => {
    expect(
      uiConfigSchema.safeParse({ auth: { publicLink: { href: "/x", label: "" } } }).success,
    ).toBe(false);
  });
});
