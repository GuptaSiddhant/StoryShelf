import { describe, expect, it } from "vitest";
import * as tables from "../db/tables/index.ts";
import * as defaults from "./row-defaults.ts";

describe("row defaults", () => {
  it.each([
    [tables.projects, defaults.PROJECT_ROW_DEFAULTS],
    [tables.builds, defaults.BUILD_ROW_DEFAULTS],
    [tables.snapshots, defaults.SNAPSHOT_ROW_DEFAULTS],
    [tables.baselines, defaults.BASELINE_ROW_DEFAULTS],
    [tables.users, defaults.USER_ROW_DEFAULTS],
  ])("$name: each value is what the database would write", (table, row) => {
    const columns = table.columns as Record<string, { spec: { defaultValue?: unknown } }>;
    const written = Object.fromEntries(
      Object.keys(row).map((key) => [key, columns[key]?.spec.defaultValue ?? null]),
    );
    expect(row).toEqual(written);
  });
});
