import { describe, expect, it } from "vitest";
import { fileValueFromEnv } from "./migrate-values.ts";
import { serverSetting } from "./registry.ts";

describe("fileValueFromEnv", () => {
  it("keeps a string as the old reader took it, padding included", () => {
    expect(fileValueFromEnv(serverSetting("dataDir"), "/srv/shelf")).toBe("/srv/shelf");
    expect(fileValueFromEnv(serverSetting("dataDir"), "/srv/shelf ")).toBe("/srv/shelf ");
  });

  it("reads numbers, booleans and lists from their text", () => {
    expect(fileValueFromEnv(serverSetting("capture.concurrency"), " 3 ")).toBe(3);
    expect(fileValueFromEnv(serverSetting("serverTiming"), "true")).toBe(true);
    expect(fileValueFromEnv(serverSetting("auth.readOnlyAccounts"), "a@x.dev, b@x.dev")).toEqual([
      "a@x.dev",
      "b@x.dev",
    ]);
  });

  it("gives the special settings their old meaning, and no value to a text no key accepts", () => {
    expect(fileValueFromEnv(serverSetting("capture.enabled"), "off")).toBe(false);
    expect(fileValueFromEnv(serverSetting("trustProxy"), "0")).toBe(false);
    expect(fileValueFromEnv(serverSetting("capture.concurrency"), "many")).toBeUndefined();
  });
});
