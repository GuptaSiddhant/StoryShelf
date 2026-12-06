import { describe, expect, it } from "vitest";
import { aiSettingsFrom, operatorConfigFrom, trustProxyFrom, uiFrom } from "./settings.ts";

describe("trustProxyFrom", () => {
  it("trusts Fly-Client-IP on Fly when the file leaves it out, and nothing elsewhere", () => {
    expect(trustProxyFrom({}, { FLY_APP_NAME: "storyshelf" })).toBe("fly");
    expect(trustProxyFrom({}, {})).toBeUndefined();
    expect(trustProxyFrom({}, { FLY_APP_NAME: "" })).toBeUndefined();
  });

  it("lets trustProxy decide, false opting out on Fly too", () => {
    expect(trustProxyFrom({ trustProxy: false }, { FLY_APP_NAME: "x" })).toBeUndefined();
    expect(trustProxyFrom({ trustProxy: 2 }, { FLY_APP_NAME: "x" })).toBe(2);
    expect(trustProxyFrom({ trustProxy: ["10.0.0.0/8"] }, {})).toEqual(["10.0.0.0/8"]);
  });
});

describe("uiFrom", () => {
  it("is undefined while no brand or sign-in text is set", () => {
    expect(uiFrom({})).toBeUndefined();
    expect(uiFrom({ branding: { signIn: {} } })).toBeUndefined();
  });

  it("reads the brand and the sign-in text, and only the text without a brand", () => {
    expect(
      uiFrom({
        branding: {
          name: "Demo",
          logoUrl: "/logo.svg",
          signIn: { title: "Welcome", helpText: "Hi" },
        },
      }),
    ).toEqual({ name: "Demo", logo: "/logo.svg", auth: { title: "Welcome", helpText: "Hi" } });
    expect(uiFrom({ branding: { signIn: { helpText: "Hi" } } })).toEqual({
      auth: { helpText: "Hi" },
    });
  });

  it("adds the public link, with a default label", () => {
    expect(
      uiFrom({ branding: { signIn: { publicLink: { href: "https://x.test" } } } })?.auth
        ?.publicLink,
    ).toEqual({
      href: "https://x.test",
      label: "Browse without an account",
    });
    expect(
      uiFrom({ branding: { signIn: { publicLink: { href: "/demo/", label: "Look" } } } })?.auth
        ?.publicLink?.label,
    ).toBe("Look");
  });
});

describe("operatorConfigFrom and aiSettingsFrom", () => {
  it("put each operator limit the file sets at its option, the file holding option values", () => {
    const file = {
      retention: { purgeTtlDays: 30, branchTtlDays: null },
      uploads: { maxBytes: 500_000_000 },
      capture: { assetCacheSeconds: 60, viewports: [{ name: "d", width: 1, height: 2 }] },
      builds: { supersedeOnCreate: true },
      serverTiming: true,
      outbound: { allowHosts: ["gitlab.internal"], allowHttp: true },
      ai: { model: "claude-sonnet-5-5", dailyTokens: 5 },
    };
    expect(operatorConfigFrom(file)).toEqual({
      purgeTtlDays: 30,
      branchTtlDays: null,
      maxUploadBytes: 500_000_000,
      captureAssets: { cacheMaxAgeSeconds: 60 },
      viewports: [{ name: "d", width: 1, height: 2 }],
      supersedeOnCreate: true,
      serverTiming: true,
      outbound: { allowHosts: ["gitlab.internal"], allowHttp: true },
    });
    expect(aiSettingsFrom(file)).toEqual({ model: "claude-sonnet-5-5", dailyTokens: 5 });
    expect(operatorConfigFrom({})).toEqual({});
  });

  it("puts updateCheck.enabled from the file at config.updateCheck, and nothing when unset", () => {
    expect(operatorConfigFrom({ updateCheck: { enabled: false } })).toEqual({ updateCheck: false });
    expect(operatorConfigFrom({ updateCheck: { enabled: true } })).toEqual({ updateCheck: true });
    expect(operatorConfigFrom({})).toEqual({});
  });
});
