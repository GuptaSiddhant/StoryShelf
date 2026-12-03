import { describe, expect, it } from "vitest";
import { BootRefusal } from "./env.ts";
import { purgeTtlDaysFromEnv, trustProxyFromEnv, uiFromEnv } from "./settings.ts";

describe("purgeTtlDaysFromEnv", () => {
  it("is off while unset or empty, so an upgrade never starts deleting builds", () => {
    expect(purgeTtlDaysFromEnv({})).toBeUndefined();
    expect(purgeTtlDaysFromEnv({ SHELF_PURGE_TTL_DAYS: "" })).toBeUndefined();
  });

  it("reads a positive whole number of days", () => {
    expect(purgeTtlDaysFromEnv({ SHELF_PURGE_TTL_DAYS: "7" })).toBe(7);
  });

  it.each(["0", "-1", "1.5", "7d", "seven"])("refuses %s", (value) => {
    expect(() => purgeTtlDaysFromEnv({ SHELF_PURGE_TTL_DAYS: value })).toThrow(BootRefusal);
  });
});

describe("trustProxyFromEnv", () => {
  it("trusts Fly-Client-IP on Fly when nothing is declared", () => {
    expect(trustProxyFromEnv({ FLY_APP_NAME: "storyshelf" })).toBe("fly");
  });

  it("trusts nothing off Fly", () => {
    expect(trustProxyFromEnv({})).toBeUndefined();
    expect(trustProxyFromEnv({ FLY_APP_NAME: "" })).toBeUndefined();
  });

  it("lets SHELF_TRUST_PROXY decide, including false on Fly", () => {
    expect(trustProxyFromEnv({ FLY_APP_NAME: "x", SHELF_TRUST_PROXY: "false" })).toBeUndefined();
    expect(trustProxyFromEnv({ FLY_APP_NAME: "x", SHELF_TRUST_PROXY: "2" })).toBe(2);
    expect(trustProxyFromEnv({ SHELF_TRUST_PROXY: "fly" })).toBe("fly");
  });
});

describe("uiFromEnv", () => {
  it("is undefined while no brand or sign-in text is set", () => {
    expect(uiFromEnv({})).toBeUndefined();
    expect(uiFromEnv({ SHELF_BRAND_NAME: "", SHELF_AUTH_HELP_TEXT: "" })).toBeUndefined();
  });

  it("reads the brand and the sign-in text", () => {
    expect(
      uiFromEnv({
        SHELF_BRAND_NAME: "Demo",
        SHELF_LOGO_URL: "/logo.svg",
        SHELF_AUTH_TITLE: "Welcome",
        SHELF_AUTH_HELP_TEXT: "Sign in as the demo user.",
      }),
    ).toEqual({
      name: "Demo",
      logo: "/logo.svg",
      auth: { title: "Welcome", helpText: "Sign in as the demo user." },
    });
  });

  it("carries only the sign-in text when there is no brand", () => {
    expect(uiFromEnv({ SHELF_AUTH_HELP_TEXT: "Hi" })).toEqual({ auth: { helpText: "Hi" } });
  });

  it("adds the public link, with a default label", () => {
    expect(uiFromEnv({ SHELF_AUTH_PUBLIC_LINK_URL: "https://x.test" })?.auth?.publicLink).toEqual({
      href: "https://x.test",
      label: "Browse without an account",
    });
    expect(
      uiFromEnv({
        SHELF_AUTH_PUBLIC_LINK_URL: "https://x.test",
        SHELF_AUTH_PUBLIC_LINK_LABEL: "Look",
      })?.auth?.publicLink?.label,
    ).toBe("Look");
  });
});
