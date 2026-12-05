import { describe, expect, it } from "vitest";
import {
  authFrom,
  BootRefusal,
  captureEnabled,
  hasCaptureBrowser,
  imageOptionsFrom,
  isLoopback,
  runnerOptionsFrom,
  storybookHostingFrom,
} from "./env.ts";

const SECRET = "s".repeat(32);
const PASSWORD = "a-long-password-value";

describe("captureEnabled", () => {
  it("follows capture.enabled, and the image's browser when the file leaves it out", () => {
    expect(captureEnabled({}, true)).toBe(true);
    expect(captureEnabled({ capture: { enabled: false } }, true)).toBe(false);
    // The -hosting variant with a user's file that does not mention capture: still off.
    expect(captureEnabled({}, false)).toBe(false);
    expect(captureEnabled({ capture: { enabled: false } }, false)).toBe(false);
  });

  it("refuses capture on an image with no browser instead of failing every build", () => {
    expect(() => captureEnabled({ capture: { enabled: true } }, false)).toThrow(BootRefusal);
    expect(() => captureEnabled({ capture: { enabled: true } }, false)).toThrow(
      /-hosting variant/u,
    );
  });
});

describe("hasCaptureBrowser", () => {
  it("is whether playwright-core resolves (the hosting variant drops it)", () => {
    expect(hasCaptureBrowser()).toBe(true);
    expect(
      hasCaptureBrowser(() => {
        throw new Error("Cannot find module");
      }),
    ).toBe(false);
  });
});

describe("runnerOptionsFrom and imageOptionsFrom", () => {
  it("pass only the tunables the file sets", () => {
    expect(runnerOptionsFrom({})).toEqual({});
    expect(
      runnerOptionsFrom({ capture: { concurrency: 2, reusePages: false, enabled: true } }),
    ).toEqual({
      concurrency: 2,
      reusePages: false,
    });
    expect(imageOptionsFrom({})).toEqual({});
    expect(imageOptionsFrom({ imageEngine: { kind: "sharp", diffWorkers: 0 } })).toEqual({
      images: { engine: "sharp" },
      compare: { threads: 0 },
    });
  });
});

describe("storybookHostingFrom", () => {
  it("is unset by default, and takes trusted, sandboxed and subdomain with its base domain", () => {
    expect(storybookHostingFrom({})).toBeUndefined();
    expect(storybookHostingFrom({ storybookHosting: { mode: "sandboxed" } })).toEqual({
      mode: "sandboxed",
    });
    expect(
      storybookHostingFrom({
        storybookHosting: { mode: "subdomain", baseDomain: "stories.example.com" },
      }),
    ).toEqual({ mode: "subdomain", baseDomain: "stories.example.com" });
  });

  it("refuses subdomain without a base domain, and a base domain without subdomain", () => {
    expect(() => storybookHostingFrom({ storybookHosting: { mode: "subdomain" } })).toThrow(
      "storybookHosting.mode subdomain needs storybookHosting.baseDomain",
    );
    expect(() => storybookHostingFrom({ storybookHosting: { baseDomain: "x.example" } })).toThrow(
      BootRefusal,
    );
  });
});

describe("authFrom", () => {
  const env = { SHELF_ADMIN_PASSWORD: PASSWORD, SHELF_SECRET: SECRET };

  it("signs in with the password and secret, the email from the file or its default", () => {
    expect(authFrom({}, env)).toEqual({
      mode: "password",
      password: PASSWORD,
      email: "admin@example.com",
      secret: SECRET,
    });
    expect(authFrom({ auth: { admin: { email: "ops@example.com" } } }, env)).toMatchObject({
      email: "ops@example.com",
    });
  });

  it("refuses a missing or short secret, or a missing password, instead of turning auth off", () => {
    expect(() => authFrom({}, { SHELF_ADMIN_PASSWORD: PASSWORD })).toThrow(
      /^SHELF_SECRET is unset/u,
    );
    expect(() => authFrom({}, { SHELF_SECRET: SECRET })).toThrow(/^SHELF_ADMIN_PASSWORD is unset/u);
    expect(() => authFrom({}, { ...env, SHELF_SECRET: "short-secret" })).toThrow(
      /^SHELF_SECRET is shorter than 32/u,
    );
  });

  it("opens every route only with auth.mode none, and refuses it beside a password", () => {
    expect(authFrom({ auth: { mode: "none" } }, {})).toEqual({ mode: "none" });
    expect(() => authFrom({ auth: { mode: "none" } }, env)).toThrow(
      "auth.mode is none and SHELF_ADMIN_PASSWORD is set",
    );
  });

  it("refuses auth.oidc, which the image cannot apply", () => {
    expect(() => authFrom({ auth: { oidc: { issuer: "https://login.example" } } }, env)).toThrow(
      /^auth.oidc/u,
    );
  });

  it("never echoes the password or the secret", () => {
    const short = "short-secret-value";
    for (const attempt of [
      () => authFrom({}, { SHELF_ADMIN_PASSWORD: PASSWORD, SHELF_SECRET: short }),
      () => authFrom({ auth: { mode: "none" } }, env),
    ]) {
      expect(attempt).toThrow(BootRefusal);
      expect(attempt).not.toThrow(new RegExp(`${PASSWORD}|${short}|${SECRET}`, "u"));
    }
  });
});

describe("isLoopback", () => {
  it("tells loopback addresses from the wildcard and public ones", () => {
    expect(["localhost", "127.0.0.1", "::1"].map((host) => isLoopback(host))).toEqual([
      true,
      true,
      true,
    ]);
    expect(["0.0.0.0", "10.0.0.1"].map((host) => isLoopback(host))).toEqual([false, false]);
  });
});
