import { describe, expect, it } from "vitest";
import { isMigratedRow } from "./migrated-row.ts";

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
