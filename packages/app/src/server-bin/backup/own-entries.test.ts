import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findOwnEntries, ownNames } from "./own-entries.ts";

/** A data directory with `dirs` in it, and a directory elsewhere. */
function layout(...dirs: string[]): { root: string; elsewhere: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "storyshelf-own-")));
  for (const dir of ["data", "elsewhere", ...dirs.map((name) => `data/${name}`)]) {
    mkdirSync(join(base, dir), { recursive: true });
  }
  return { root: join(base, "data"), elsewhere: join(base, "elsewhere") };
}

describe("findOwnEntries", () => {
  it("names the top-level directories that hold the database and the archives", async () => {
    const { root } = layout("db/live", "backups/daily", "db2", "content");
    const own = await findOwnEntries(
      { storage: root, database: join(root, "db/live/shelf.db") },
      join(root, "backups/daily"),
    );
    expect(own).toMatchObject({ archives: ["backups"], database: ["db"] });
    expect(ownNames(own)).toEqual([
      "backups",
      "db",
      "shelf.db",
      "shelf.db-wal",
      "shelf.db-shm",
      "shelf.db-journal",
    ]);
  });

  it("finds none when they are at the top, around it, or elsewhere", async () => {
    const { root, elsewhere } = layout("content");
    for (const dir of [root, join(root, ".."), elsewhere]) {
      // oxlint-disable-next-line no-await-in-loop -- one layout at a time
      const own = await findOwnEntries({ storage: root, database: join(dir, "shelf.db") }, dir);
      expect(own).toMatchObject({ archives: [], database: [] });
    }
  });

  it("follows links, but not one that leads to the storage directory itself", async () => {
    const { root, elsewhere } = layout("db");
    symlinkSync(elsewhere, join(root, "linked"));
    symlinkSync(join(root, ".."), join(root, "around"));
    symlinkSync(join(root, "gone"), join(root, "dangling"));
    const own = await findOwnEntries(
      { storage: root, database: join(elsewhere, "shelf.db") },
      join(root, "db"),
    );
    expect(own).toMatchObject({ archives: ["db"], database: ["linked"] });
  });
});
