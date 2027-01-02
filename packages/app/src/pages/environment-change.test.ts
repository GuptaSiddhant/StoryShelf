import { describe, expect, it } from "vitest";
import {
  describeChange,
  environmentChangeOf,
  isMigrated,
  labelOf,
  migrationOutcome,
  summariseEnvironmentChanges,
  summarisePartlyUnknown,
} from "./environment-change.ts";

const fingerprint = (browserVersion: string) => ({
  engine: "chromium",
  browserVersion,
  platform: "linux-x64",
  deviceScaleFactor: 1,
  fontsHash: null,
  viewport: { width: 1280, height: 720 },
  sizing: {},
});

const change = (from: string, to: string, changed = ["browserVersion"]) => ({
  envChange: JSON.stringify({ changed, from: fingerprint(from), to: fingerprint(to) }),
});

describe("environmentChangeOf", () => {
  it("parses a recorded change", () => {
    expect(environmentChangeOf(change("124", "126"))?.changed).toEqual(["browserVersion"]);
  });

  it("is null for no change, junk or a malformed value", () => {
    expect(environmentChangeOf({ envChange: null })).toBeNull();
    expect(environmentChangeOf({ envChange: "" })).toBeNull();
    expect(environmentChangeOf({ envChange: "not json" })).toBeNull();
    expect(environmentChangeOf({ envChange: '{"changed":"x"}' })).toBeNull();
  });
});

describe("summariseEnvironmentChanges", () => {
  it("is null when no snapshot was migrated", () => {
    expect(summariseEnvironmentChanges([{ envChange: null }, { envChange: null }])).toBeNull();
  });

  it("counts migrated snapshots and reports a shared browser version change", () => {
    const summary = summariseEnvironmentChanges([
      change("124", "126"),
      change("124", "126"),
      { envChange: null },
    ]);
    expect(summary).toEqual({
      count: 2,
      fields: ["browser version"],
      browserVersion: { from: "124", to: "126" },
    });
  });

  it("merges distinct fields and drops the version pair when snapshots disagree", () => {
    const summary = summariseEnvironmentChanges([
      change("124", "126"),
      change("120", "126", ["browserVersion", "fontsHash"]),
    ]);
    expect(summary?.fields).toEqual(["browser version", "installed fonts"]);
    expect(summary?.browserVersion).toBeUndefined();
  });

  it("labels unknown components as themselves", () => {
    expect(labelOf("fontsHash")).toBe("installed fonts");
    expect(labelOf("somethingNew")).toBe("somethingNew");
  });
});

const unknownOnly = (unknown: string[]) => ({
  envChange: JSON.stringify({
    changed: [],
    unknown,
    from: fingerprint("124"),
    to: fingerprint("124"),
  }),
});

describe("components compared as unknown across measurement versions", () => {
  it("are not a migration: a record with nothing changed is left out of the migration summary", () => {
    expect(summariseEnvironmentChanges([unknownOnly(["fontsHash"])])).toBeNull();
    const mixed = summariseEnvironmentChanges([unknownOnly(["fontsHash"]), change("124", "126")]);
    expect(mixed?.count).toBe(1);
  });

  it("are summarised on their own, with labels", () => {
    expect(summarisePartlyUnknown([{ envChange: null }, change("124", "126")])).toBeNull();
    expect(
      summarisePartlyUnknown([
        unknownOnly(["fontsHash"]),
        unknownOnly(["fontsHash", "platform"]),
        { envChange: null },
      ]),
    ).toEqual({ count: 2, fields: ["installed fonts", "host platform"] });
  });
});

const migrated = (compared: boolean, diffRatio: number | null, diffPassed: boolean | null) => ({
  envChange: JSON.stringify({
    changed: ["browserVersion"],
    from: fingerprint("124"),
    to: fingerprint("126"),
    migration: { compared },
  }),
  diffRatio,
  diffPassed,
});

describe("environment migrations", () => {
  const main = { isDefault: true };

  it("recognises a recorded migration anywhere, and an older row by its default-branch build", () => {
    expect(isMigrated(migrated(true, 0, true))).toBe(true);
    expect(isMigrated(change("124", "126"))).toBe(false);
    expect(isMigrated(change("124", "126"), main)).toBe(true);
    expect(isMigrated(change("124", "126"), { isDefault: false })).toBe(false);
  });

  it("never counts an unknown component as a migration", () => {
    expect(isMigrated(unknownOnly(["fontsHash"]), main)).toBe(false);
    expect(isMigrated({ envChange: null }, main)).toBe(false);
  });

  it("sorts the differences by size and keeps the uncompared apart from the equal", () => {
    const small = migrated(true, 0.02, false);
    const large = migrated(true, 0.4, false);
    const legacy = { ...change("124", "126"), diffRatio: 0, diffPassed: true };
    const rows = [small, migrated(true, 0, true), large, migrated(false, null, null), legacy];
    expect(migrationOutcome(rows, main)).toEqual({
      count: 5,
      different: [large, small],
      within: 1,
      notCompared: 2,
    });
  });

  it("names the values that read as one, and only the component otherwise", () => {
    const read = environmentChangeOf(change("124", "126", ["browserVersion", "fontsHash"]));
    expect(read && describeChange(read)).toBe("browser version (124 → 126), installed fonts");
  });
});
