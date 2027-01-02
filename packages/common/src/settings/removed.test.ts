import { describe, expect, it } from "vitest";
import { REMOVED_SETTINGS } from "./names.ts";
import { refuseRemovedSettings, RemovedSettingError, removedSettingsIn } from "./removed.ts";

const VALUE = "a-value-that-must-never-be-echoed";

function refusal(env: Record<string, string>): RemovedSettingError | undefined {
  try {
    refuseRemovedSettings(env);
  } catch (error) {
    return error as RemovedSettingError;
  }
  return undefined;
}

describe("refuseRemovedSettings (ADR 0056, decision 7)", () => {
  it("boots without any moved name, and ignores empty values", () => {
    expect(refusal({})).toBeUndefined();
    expect(refusal({ SHELF_DATA_DIR: "", SHELF_SECRET: VALUE, PORT: "3000" })).toBeUndefined();
  });

  it.each(Object.entries(REMOVED_SETTINGS))("refuses %s, naming its key path %s", (name, key) => {
    const error = refusal({ [name]: VALUE });
    expect(error).toBeInstanceOf(RemovedSettingError);
    expect(error?.message).toContain(`  ${name} -> ${key}`);
    expect(error?.message).not.toContain(VALUE);
  });

  it.each(Object.keys(REMOVED_SETTINGS))(
    "still refuses %s with a leftover SHELF_ALLOW_OLD_NAMES=1",
    (name) => {
      const error = refusal({ [name]: VALUE, SHELF_ALLOW_OLD_NAMES: "1" });
      expect(error).toBeInstanceOf(RemovedSettingError);
    },
  );

  it("lists every moved name at once and points at config migrate", () => {
    const error = refusal({ SHELF_DATA_DIR: VALUE, SHELF_STORYBOOK_HOSTING: "sandboxed" });
    expect(error?.removals).toEqual([
      { name: "SHELF_DATA_DIR", key: "dataDir" },
      { name: "SHELF_STORYBOOK_HOSTING", key: "storybookHosting.mode" },
    ]);
    expect(error?.message).toContain("storyshelf-server config migrate");
  });

  it("reports the same pairs through removedSettingsIn", () => {
    expect(removedSettingsIn({ SHELF_S3_BUCKET: "b", SHELF_GCS_BUCKET: "" })).toEqual([
      { name: "SHELF_S3_BUCKET", key: "storage.bucket" },
    ]);
  });

  it("never lists a secret as removed", () => {
    for (const secret of ["SHELF_SECRET", "SHELF_ADMIN_PASSWORD", "SHELF_SMTP_PASS"]) {
      expect(Object.keys(REMOVED_SETTINGS)).not.toContain(secret);
    }
  });
});
