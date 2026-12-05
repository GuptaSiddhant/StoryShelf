import { describe, expect, it } from "vitest";
import { FLY_DEFAULT_GRACE_SECONDS, shutdownGraceMs } from "./shutdown-grace.ts";

describe("shutdownGraceMs", () => {
  it("reads SHELF_SHUTDOWN_GRACE_SECONDS as milliseconds", () => {
    expect(shutdownGraceMs({ SHELF_SHUTDOWN_GRACE_SECONDS: "25" })).toBe(25_000);
    expect(shutdownGraceMs({ SHELF_SHUTDOWN_GRACE_SECONDS: "0", FLY_APP_NAME: "demo" })).toBe(0);
  });

  it("defaults below Fly's kill timeout on Fly, and leaves startServer's default elsewhere", () => {
    expect(shutdownGraceMs({ FLY_APP_NAME: "demo" })).toBe(FLY_DEFAULT_GRACE_SECONDS * 1000);
    expect(shutdownGraceMs({})).toBeUndefined();
    expect(shutdownGraceMs({ SHELF_SHUTDOWN_GRACE_SECONDS: "" })).toBeUndefined();
  });

  it("refuses a value that is not a whole number of seconds", () => {
    for (const raw of ["2.5", "-1", "ten", "10s"]) {
      expect(() => shutdownGraceMs({ SHELF_SHUTDOWN_GRACE_SECONDS: raw })).toThrow(
        "SHELF_SHUTDOWN_GRACE_SECONDS must be a whole number of seconds",
      );
    }
  });

  it("takes shutdownGraceSeconds from the config file first, including 0", () => {
    expect(shutdownGraceMs({}, { shutdownGraceSeconds: 25 })).toBe(25_000);
    expect(shutdownGraceMs({ FLY_APP_NAME: "x" }, { shutdownGraceSeconds: 0 })).toBe(0);
    expect(shutdownGraceMs({ FLY_APP_NAME: "x" }, {})).toBe(3000);
  });
});
