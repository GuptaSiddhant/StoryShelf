import { describe, expect, it } from "vitest";
import { isMigratedRow, isMismatchRow } from "./migrated-row.ts";

const known = JSON.stringify({ changed: ["browserVersion"], from: null, to: {} });
const unknown = JSON.stringify({ changed: [], unknown: ["fontsHash"], from: null, to: {} });

describe("isMigratedRow", () => {
  it("is a known change on a default-branch build, and nothing else", () => {
    const main = { isDefault: true };
    expect(isMigratedRow({ envChange: known }, main)).toBe(true);
    expect(isMigratedRow({ envChange: unknown }, main)).toBe(false);
    expect(isMigratedRow({ envChange: null }, main)).toBe(false);
    expect(isMigratedRow({}, main)).toBe(false);
    expect(isMigratedRow({ envChange: known }, { isDefault: false })).toBe(false);
    expect(isMigratedRow({ envChange: known }, {})).toBe(false);
  });
});

describe("isMismatchRow", () => {
  it("is a known change on a build that is not a default-branch build, and nothing else", () => {
    const branch = { isDefault: false };
    const unrecorded = JSON.stringify({ changed: ["unknown"], from: null, to: {} });
    expect(isMismatchRow({ envChange: known }, branch)).toBe(true);
    expect(isMismatchRow({ envChange: unknown }, branch)).toBe(false);
    expect(isMismatchRow({ envChange: unrecorded }, branch)).toBe(false);
    expect(isMismatchRow({ envChange: null }, branch)).toBe(false);
    expect(isMismatchRow({ envChange: known }, { isDefault: true })).toBe(false);
    expect(isMismatchRow({ envChange: known }, {})).toBe(false);
  });
});
