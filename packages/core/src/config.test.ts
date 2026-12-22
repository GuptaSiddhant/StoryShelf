import { describe, expect, it } from "vitest";
import {
  maxOfflineDaysOf,
  MIN_SECRET_LENGTH,
  outboundFromEnv,
  outboundLogFields,
  parseTrustProxy,
  resolveOutboundConfig,
  uiConfigSchema,
  validateConfig,
} from "./config.ts";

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

const NEW = "n".repeat(32);
const SAME = "s".repeat(32);

describe("validateConfig secret minimums", () => {
  it.each([
    ["secret", "SHELF_SECRET"],
    ["adminToken", "SHELF_ADMIN_TOKEN"],
  ])("refuses a short %s, naming %s and the minimum, never the value", (key, name) => {
    const short = "q".repeat(MIN_SECRET_LENGTH - 1);
    let message = "";
    try {
      validateConfig({ [key]: short });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`${name} must be at least 32 characters`);
    expect(message).toContain("openssl rand -hex 32");
    expect(message).not.toContain(short);
  });

  it.each(["secret", "adminToken"])("accepts a %s of exactly the minimum", (key) => {
    const value = "q".repeat(MIN_SECRET_LENGTH);
    expect(validateConfig({ [key]: value })).toMatchObject({ [key]: value });
  });

  it("lets a shorter previousSecret be rotated away", () => {
    expect(validateConfig({ secret: NEW, previousSecret: "short" }).previousSecret).toBe("short");
  });
});

describe("validateConfig secret rotation", () => {
  it("accepts previousSecret alongside a different secret", () => {
    const config = validateConfig({ secret: NEW, previousSecret: "old" });
    expect(config.previousSecret).toBe("old");
  });

  it("accepts migrateCredentialsOnBoot", () => {
    expect(
      validateConfig({ secret: NEW, previousSecret: "old", migrateCredentialsOnBoot: true })
        .migrateCredentialsOnBoot,
    ).toBe(true);
  });

  it("rejects previousSecret without secret", () => {
    expect(() => validateConfig({ previousSecret: "old" })).toThrow(
      "previousSecret requires secret",
    );
  });

  it("rejects previousSecret equal to secret", () => {
    expect(() => validateConfig({ secret: SAME, previousSecret: SAME })).toThrow("must differ");
  });

  it("does not take an array of previous secrets", () => {
    expect(() => validateConfig({ secret: NEW, previousSecret: ["old"] })).toThrow(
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

/** The message `outboundFromEnv` throws for an allow-list value, or "" when it accepts it. */
function thrownFor(value: string): string {
  try {
    outboundFromEnv({ SHELF_OUTBOUND_ALLOW_HOSTS: value });
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

describe("outboundFromEnv", () => {
  it("is undefined when neither variable is set or both are empty", () => {
    expect(outboundFromEnv({})).toBeUndefined();
    expect(
      outboundFromEnv({ SHELF_OUTBOUND_ALLOW_HOSTS: " ", SHELF_OUTBOUND_ALLOW_HTTP: "" }),
    ).toBeUndefined();
  });

  it("parses comma-separated exact hosts and host:port, and the http switch", () => {
    expect(
      outboundFromEnv({
        SHELF_OUTBOUND_ALLOW_HOSTS: " GitLab.Internal , jira.internal:8443,10.0.0.5 ",
        SHELF_OUTBOUND_ALLOW_HTTP: "true",
      }),
    ).toEqual({
      allowHosts: ["gitlab.internal", "jira.internal:8443", "10.0.0.5"],
      allowHttp: true,
    });
    expect(outboundFromEnv({ SHELF_OUTBOUND_ALLOW_HTTP: "false" })).toEqual({ allowHttp: false });
  });

  it.each([
    ["*.internal", /"\*\.internal" is a wildcard/u],
    ["https://gitlab.internal", /"https:\/\/gitlab\.internal" has a scheme/u],
    ["gitlab.internal/api", /has a path/u],
    ["10.0.0.0/8", /is a CIDR range/u],
    ["gitlab.internal,,jira.internal", /"" is empty/u],
    ["169.254.169.254", /metadata/u],
    ["fd00:ec2::254", /metadata/u],
    ["metadata.google.internal", /metadata/u],
  ])("refuses %j at boot, naming the entry", (value, message) => {
    expect(() => outboundFromEnv({ SHELF_OUTBOUND_ALLOW_HOSTS: value })).toThrow(message);
  });

  it("names the bad entry, never the whole value, and hides an entry with credentials", () => {
    const message = thrownFor("good.internal,bad/path");
    expect(message).toBe(
      'SHELF_OUTBOUND_ALLOW_HOSTS: "bad/path" has a path or other characters a host does not',
    );
    expect(message).not.toContain("good.internal");
    const query = thrownFor("good.internal,gitlab.internal?token=hunter3#frag");
    expect(query).toBe(
      "SHELF_OUTBOUND_ALLOW_HOSTS: entry 2 has a path or other characters a host does not",
    );
    expect(query).not.toContain("hunter3");
    const secret = thrownFor("good.internal,user:hunter2@gitlab.internal");
    expect(secret).toBe("SHELF_OUTBOUND_ALLOW_HOSTS: entry 2 has a username or password");
    expect(secret).not.toContain("hunter2");
  });

  it("refuses an http switch that is not true or false", () => {
    expect(() => outboundFromEnv({ SHELF_OUTBOUND_ALLOW_HTTP: "yes" })).toThrow(
      "SHELF_OUTBOUND_ALLOW_HTTP must be true or false",
    );
  });
});

describe("resolveOutboundConfig", () => {
  const env = { SHELF_OUTBOUND_ALLOW_HOSTS: "gitlab.internal" };

  it("uses the environment when code options set no outbound", () => {
    expect(resolveOutboundConfig(env)).toEqual({
      outbound: { allowHosts: ["gitlab.internal"] },
      source: "env",
      envIgnored: false,
    });
    expect(resolveOutboundConfig({})).toEqual({
      outbound: undefined,
      source: "none",
      envIgnored: false,
    });
  });

  it("lets an explicit outbound in code options win over the environment", () => {
    expect(resolveOutboundConfig(env, { allowHosts: ["code.internal"] })).toEqual({
      outbound: { allowHosts: ["code.internal"] },
      source: "options",
      envIgnored: true,
    });
    expect(resolveOutboundConfig({}, {})).toEqual({
      outbound: {},
      source: "options",
      envIgnored: false,
    });
  });

  it("still refuses a bad variable when code options win", () => {
    expect(() =>
      resolveOutboundConfig({ SHELF_OUTBOUND_ALLOW_HOSTS: "169.254.169.254" }, {}),
    ).toThrow(/metadata/u);
  });
});

describe("outboundLogFields", () => {
  it("lists host names only, without ports, once each", () => {
    expect(
      outboundLogFields({
        allowHosts: ["gitlab.internal:8443", "gitlab.internal", "[fd00::5]:443"],
        allowHttp: true,
      }),
    ).toEqual({ allowHosts: ["gitlab.internal", "fd00::5"], allowHttp: true });
    expect(outboundLogFields()).toEqual({ allowHosts: [], allowHttp: false });
  });
});

describe("config.outbound validation", () => {
  it("accepts exact hosts and host:port, and refuses anything else", () => {
    expect(
      validateConfig({ outbound: { allowHosts: ["gitlab.internal", "jira.internal:8443"] } })
        .outbound,
    ).toEqual({ allowHosts: ["gitlab.internal", "jira.internal:8443"] });
    for (const bad of ["*.internal", "https://x.internal", "10.0.0.0/8", "169.254.169.254"]) {
      expect(() => validateConfig({ outbound: { allowHosts: [bad] } })).toThrow(
        "Invalid ShelfConfig",
      );
    }
  });
});
