import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { versionViews } from "../stories-fixtures/admin-system.ts";
import {
  NOTES_SHOWN,
  UpgradeAlert,
  VersionCard,
  upgradeAvailable,
} from "./admin-system-version.tsx";

async function html(node: unknown): Promise<string> {
  const app = new Hono();
  app.get("/", (c) => c.html((node ?? "") as never));
  return await (await app.request("/")).text();
}

describe("upgradeAvailable", () => {
  it("needs a minor or more behind, never a patch, current or unknown", () => {
    expect(upgradeAvailable(versionViews.minorsBehind.release)).toBe(true);
    expect(upgradeAvailable(versionViews.patchBehind.release)).toBe(false);
    expect(upgradeAvailable(versionViews.current.release)).toBe(false);
    expect(upgradeAvailable(versionViews.lookupOff.release)).toBe(false);
    expect(upgradeAvailable(null as never)).toBe(false);
  });
});

describe("VersionCard", () => {
  it("links the release notes between the running version and the latest", async () => {
    const text = await html(VersionCard({ version: versionViews.minorsBehind }));
    expect(text).toContain("Upgrade available");
    expect(text).toContain("changelog/#v0.7.0");
    expect(text).toContain("6 release(s)");
    expect(text).toContain("Migrated by 0.6.1");
  });

  it("caps the list of links and counts the rest", async () => {
    const newer = Array.from({ length: NOTES_SHOWN + 3 }, (_, i) => `0.${i + 1}.0`);
    const text = await html(
      VersionCard({
        version: {
          running: "0.0.5",
          release: { state: "behind", latest: "0.13.0", newer, minorsBehind: newer.length },
          schema: null,
        },
      }),
    );
    expect(text).toContain("and 3 older");
  });

  it("says unknown, with the reason, and never an error", async () => {
    const off = await html(VersionCard({ version: versionViews.lookupOff }));
    expect(off).toContain("unknown");
    expect(off).toContain("check is off");
    const failed = await html(VersionCard({ version: versionViews.lookupFailed }));
    expect(failed).toContain("could not be looked up");
    expect(failed).toContain("one minor newer");
  });

  it("names a patch behind without the upgrade badge", async () => {
    const text = await html(VersionCard({ version: versionViews.patchBehind }));
    expect(text).toContain("Patch available");
    expect(text).not.toContain("Upgrade available");
  });

  it("states an unrecorded or older schema", async () => {
    const view = {
      ...versionViews.current,
      schema: { recorded: null, decision: "migrate" },
    } as const;
    expect(await html(VersionCard({ version: view }))).toContain("No migration is recorded");
    const older = {
      ...versionViews.current,
      schema: { recorded: "0.7.0", decision: "migrate" },
    } as const;
    expect(await html(VersionCard({ version: older }))).toContain("next restart applies");
  });
});

describe("UpgradeAlert", () => {
  it("names the latest version and links to Server", async () => {
    const release = versionViews.minorsBehind.release;
    const text = await html(UpgradeAlert({ release }));
    expect(text).toContain("Upgrade available");
    expect(text).toContain("0.8.2");
    expect(text).toContain("/admin/server");
  });
});
