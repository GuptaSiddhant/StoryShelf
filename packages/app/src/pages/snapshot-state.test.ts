import { describe, expect, it } from "vitest";
import { rollupState, snapshotState } from "./snapshot-state.ts";

const change = (extra: object = {}): string =>
  JSON.stringify({ changed: ["browserVersion"], from: null, to: {}, ...extra });

describe("snapshotState", () => {
  it("names a migration as one, never as unchanged", () => {
    const migrated = { status: "unchanged" as const, envChange: change({ migration: {} }) };
    expect(snapshotState(migrated)).toEqual({ label: "Environment migrated", tone: "info" });
  });

  it("recognises a migration written before the record existed by its default-branch build", () => {
    const older = { status: "unchanged" as const, envChange: change() };
    expect(snapshotState(older, { isDefault: true }).label).toBe("Environment migrated");
    expect(snapshotState(older, { isDefault: false }).label).toBe("Unchanged");
  });

  it("names every other snapshot by its status", () => {
    expect(snapshotState({ status: "changed", envChange: null }).label).toBe("Changed");
  });

  it("keeps a reviewer's verdict on a migrated snapshot", () => {
    const rejected = { status: "rejected" as const, envChange: change({ migration: {} }) };
    expect(snapshotState(rejected).label).toBe("Rejected");
  });
});

describe("rollupState", () => {
  const same = { status: "unchanged" as const, envChange: null };
  const migrated = { status: "unchanged" as const, envChange: change() };
  const main = { isDefault: true };

  it("says migrated unless something needs more attention, and unchanged only when all are", () => {
    expect(rollupState([same, migrated], main).label).toBe("Environment migrated");
    expect(rollupState([migrated, { status: "new", envChange: null }], main).label).toBe("New");
    expect(rollupState([same, same], main).label).toBe("Unchanged");
  });
});
