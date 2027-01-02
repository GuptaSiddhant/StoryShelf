import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  clearRestoreMarker,
  halfRestore,
  refuseHalfRestore,
  restoreMarker,
  writeRestoreMarker,
} from "./restore-marker.ts";

/** An adapter that says `file` is the database it has open. */
function adapter(file: string, kind = "sqlite"): DatabaseAdapter {
  return {
    metadata: { kind, name: kind },
    all: async () => await Promise.resolve([{ seq: 0, name: "main", file }]),
  } as unknown as DatabaseAdapter;
}

const database = (): string => join(mkdtempSync(join(tmpdir(), "storyshelf-marker-")), "shelf.db");

describe("the restore marker", () => {
  it("is found from its writing until it is cleared", async () => {
    const file = database();
    expect(await halfRestore(adapter(file))).toBeUndefined();
    expect(await writeRestoreMarker(file)).toBe(true);
    expect(await writeRestoreMarker(file)).toBe(false);
    await expect(refuseHalfRestore(adapter(file))).rejects.toThrow(
      `(${restoreMarker(file)} exists)`,
    );
    await clearRestoreMarker(file);
    await expect(refuseHalfRestore(adapter(file))).resolves.toBeUndefined();
  });

  it("is looked for only beside a SQLite file", async () => {
    const file = database();
    await writeRestoreMarker(file);
    expect(await halfRestore(adapter(file, "postgres"))).toBeUndefined();
    expect(await halfRestore(adapter(""))).toBeUndefined();
  });

  it("counts as there when it cannot be looked at, or leads nowhere", async () => {
    const file = database();
    symlinkSync(`${file}.gone`, restoreMarker(file));
    expect(await halfRestore(adapter(file))).toContain("did not finish");
    // The directory of the database is a file: `lstat` fails with something else than "not there".
    const blocked = database();
    writeFileSync(blocked, "");
    expect(await halfRestore(adapter(join(blocked, "shelf.db")))).toContain("did not finish");
  });
});
