import { describe, expect, it } from "vitest";
import { envConflicts, envIsSet, fileList, fileValue, listKeyOf } from "./file-sources.ts";

describe("config file sources", () => {
  it("reads a key path and a list from the file", () => {
    const file = { capture: { concurrency: 2 }, remoteBrowsers: [{ kind: "remote" }] };
    expect(fileValue(file, "capture.concurrency")).toBe(2);
    expect(fileValue(file, "capture.missing")).toBeUndefined();
    expect(fileValue(file, "remoteBrowsers.kind")).toBeUndefined();
    expect(fileValue({ a: 1 }, "a.b")).toBeUndefined();
    expect(fileList(file, "remoteBrowsers")).toEqual([{ kind: "remote" }]);
    expect(fileList(file, "capture")).toBeUndefined();
    expect(listKeyOf("remoteBrowsers[].name")).toEqual({ list: "remoteBrowsers", field: "name" });
    expect(listKeyOf("capture.concurrency")).toBeUndefined();
  });

  it("counts an empty variable as unset, and a _FILE variant only when asked", () => {
    expect(envIsSet({ SHELF_X: "" }, "SHELF_X")).toBe(false);
    expect(envIsSet({ SHELF_X: "x" }, "SHELF_X")).toBe(true);
    expect(envIsSet({ SHELF_X_FILE: "/run/secrets/a" }, "SHELF_X")).toBe(false);
    expect(envIsSet({ SHELF_X_FILE: "/run/secrets/a" }, "SHELF_X", true)).toBe(true);
  });

  it("finds no conflict when the file and the environment set different settings", () => {
    expect(
      envConflicts(
        { capture: { concurrency: 2 } },
        { SHELF_PURGE_TTL_DAYS: "30", SHELF_SECRET: "s" },
      ),
    ).toEqual([]);
    expect(envConflicts({}, { SHELF_CAPTURE_CONCURRENCY: "2" })).toEqual([]);
  });

  it("names the key and the variable of a setting set in both, never the value", () => {
    const lines = envConflicts(
      { capture: { concurrency: 2 }, retention: { purgeTtlDays: 30 } },
      { SHELF_CAPTURE_CONCURRENCY: "sentinel-7c1f", SHELF_PURGE_TTL_DAYS: "30" },
    );
    expect(lines).toEqual([
      "capture.concurrency: set in the config file and by SHELF_CAPTURE_CONCURRENCY; each setting has one home, so remove one of them",
      "retention.purgeTtlDays: set in the config file and by SHELF_PURGE_TTL_DAYS; each setting has one home, so remove one of them",
    ]);
    expect(lines.join("\n")).not.toContain("sentinel-7c1f");
  });

  it("treats a remote browser list in the file as one home with the remote browser variables", () => {
    expect(
      envConflicts(
        { remoteBrowsers: [{ kind: "remote" }] },
        {
          SHELF_REMOTE_BROWSER_NAME: "grid",
          SHELF_REMOTE_BROWSER_SESSIONS: "2",
          SHELF_REMOTE_BROWSER_ENDPOINT: "wss://x",
        },
      ),
    ).toEqual([
      "remoteBrowsers: set in the config file and by SHELF_REMOTE_BROWSER_NAME, SHELF_REMOTE_BROWSER_SESSIONS; each setting has one home, so remove one of them",
    ]);
  });
});
