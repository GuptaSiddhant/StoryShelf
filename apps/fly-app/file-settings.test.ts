import { describe, expect, it } from "vitest";
import {
  adminEmailOf,
  aiSettingsFrom,
  coreEnv,
  dataDirOf,
  imageOptionsFrom,
  refuseAdminAsReadOnly,
  refusePlaceholders,
  operatorConfigFrom,
  runnerOptionsFrom,
  trustProxyFrom,
  uiFrom,
} from "./file-settings.ts";

describe("the demo's view of storyshelf.server.jsonc", () => {
  it("defaults the data directory to the volume and the admin to the registry's email", () => {
    expect(dataDirOf({})).toBe("/data");
    expect(dataDirOf({ dataDir: "/elsewhere" })).toBe("/elsewhere");
    expect(adminEmailOf({})).toBe("admin@example.com");
    expect(adminEmailOf({ auth: { admin: { email: "owner@example.com" } } })).toBe(
      "owner@example.com",
    );
  });

  it("trusts Fly's proxy on Fly unless the file says otherwise", () => {
    expect(trustProxyFrom({}, { FLY_APP_NAME: "storyshelf" })).toBe("fly");
    expect(trustProxyFrom({}, {})).toBeUndefined();
    expect(trustProxyFrom({ trustProxy: false }, { FLY_APP_NAME: "storyshelf" })).toBeUndefined();
    expect(trustProxyFrom({ trustProxy: 1 }, {})).toBe(1);
  });

  it("builds the brand and sign-in text, and nothing when the file sets none", () => {
    expect(uiFrom({})).toBeUndefined();
    expect(
      uiFrom({
        branding: { name: "Shelf", signIn: { helpText: "Help", publicLink: { href: "/x" } } },
      }),
    ).toEqual({
      name: "Shelf",
      auth: { helpText: "Help", publicLink: { href: "/x", label: "Browse without an account" } },
    });
  });

  it("maps the operator limits, serverTiming and the outbound list to their options", () => {
    expect(
      operatorConfigFrom({
        retention: { purgeTtlDays: 7 },
        serverTiming: true,
        outbound: { allowHosts: ["example.com"] },
      }),
    ).toMatchObject({
      purgeTtlDays: 7,
      serverTiming: true,
      outbound: { allowHosts: ["example.com"] },
    });
    expect(operatorConfigFrom({})).toEqual({});
  });

  it("reads the ai.* keys", () => {
    expect(aiSettingsFrom({ ai: { model: "claude-haiku-5-5", dailyTokens: 10 } })).toEqual({
      model: "claude-haiku-5-5",
      dailyTokens: 10,
    });
    expect(aiSettingsFrom({})).toEqual({});
  });

  it("maps imageEngine to the testing options, keeping zero diff workers", () => {
    expect(imageOptionsFrom({ imageEngine: { kind: "sharp", diffWorkers: 0 } })).toEqual({
      images: { engine: "sharp" },
      compare: { threads: 0 },
    });
    expect(imageOptionsFrom({})).toEqual({});
  });

  it("passes the capture keys to the runner", () => {
    expect(runnerOptionsFrom({ capture: { concurrency: 2 } })).toEqual({ concurrency: 2 });
    expect(runnerOptionsFrom({})).toEqual({});
  });

  it("hands core's readers the file's integration keys by their variable names, keeping the secrets", () => {
    const env = coreEnv(
      { notifications: { smtp: { host: "smtp.example.com", from: "a@example.com" } } },
      { SHELF_SMTP_PASS: "secret" },
    );
    expect(env).toMatchObject({
      SHELF_SMTP_HOST: "smtp.example.com",
      SHELF_SMTP_FROM: "a@example.com",
      SHELF_SMTP_PASS: "secret",
    });
    expect(coreEnv({ serverTiming: true }, {})).toEqual({});
  });
});

describe("refusePlaceholders", () => {
  it("names every key path that still holds the placeholder", () => {
    expect(() =>
      refusePlaceholders({
        storage: { bucket: "REPLACE-ME-bucket" },
        auth: { admin: { email: "REPLACE-ME@example.com" }, readOnlyAccounts: ["REPLACE-ME@x.y"] },
      }),
    ).toThrow(
      "storyshelf.server.jsonc still holds REPLACE-ME at storage.bucket, auth.admin.email, auth.readOnlyAccounts.0;",
    );
  });

  it("passes a file without one", () => {
    expect(() =>
      refusePlaceholders({ storage: { bucket: "real" }, serverTiming: true }),
    ).not.toThrow();
  });
});

describe("refuseAdminAsReadOnly", () => {
  it("refuses the admin email in the read-only list, whatever its case", () => {
    expect(() =>
      refuseAdminAsReadOnly({
        auth: {
          admin: { email: "Demo@Storyshelf.js.org" },
          readOnlyAccounts: ["demo@storyshelf.js.org"],
        },
      }),
    ).toThrow("auth.admin.email is also listed in auth.readOnlyAccounts");
  });

  it("passes a separate admin", () => {
    expect(() =>
      refuseAdminAsReadOnly({
        auth: {
          admin: { email: "owner@example.com" },
          readOnlyAccounts: ["demo@storyshelf.js.org"],
        },
      }),
    ).not.toThrow();
  });
});
