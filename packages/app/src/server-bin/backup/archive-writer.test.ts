import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type * as PromisesModule from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { writeArchive, type ArchiveInput } from "./archive-writer.ts";
import { readArchiveManifest } from "./manifest.ts";

// A purge can delete a file between the listing and the read, and a disk can lose the end of one.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof PromisesModule>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const path = String(args[0]);
      if (path.endsWith("purged.png")) await actual.rm(path);
      const handle = await actual.open(...args);
      if (path.endsWith("short.png")) {
        const { mtimeMs } = await handle.stat();
        Object.assign(handle, { stat: async () => await Promise.resolve({ size: 99, mtimeMs }) });
      }
      return handle;
    },
  };
});

/** An archive's input over a storage directory that holds `files` in `p1/`. */
function input(...files: string[]): ArchiveInput & { target: string } {
  const dir = mkdtempSync(join(tmpdir(), "storyshelf-writer-"));
  mkdirSync(join(dir, "storage/p1"), { recursive: true });
  for (const file of files) writeFileSync(join(dir, "storage/p1", file), "png");
  writeFileSync(join(dir, "db"), "sqlite");
  return {
    target: join(dir, "a.tar.gz"),
    snapshot: join(dir, "db"),
    storage: join(dir, "storage"),
    directories: ["p1"],
    facts: {
      createdAt: "2027-01-02T00:00:00.000Z",
      storyshelfVersion: "1.2.3",
      schemaRelease: null,
    },
  };
}

describe("writeArchive", () => {
  it("counts a file that is deleted before it is read, and archives the rest", async () => {
    const { target, ...rest } = input("a.png", "purged.png", "b.png");
    const totals = await writeArchive(target, rest);
    expect(totals).toEqual({
      database: { bytes: 6 },
      storage: { files: 2, bytes: 6 },
      vanished: 1,
    });
    expect(await readArchiveManifest(target)).toMatchObject({
      complete: true,
      storage: { files: 2, bytes: 6 },
    });
    const listed = execFileSync("tar", ["-tzf", target], { encoding: "utf8" });
    expect(listed).not.toContain("purged.png");
  });

  it("fails on a file that ends early, and the manifest never says complete", async () => {
    const { target, ...rest } = input("short.png");
    await expect(writeArchive(target, rest)).rejects.toThrow(
      "storage/p1/short.png changed while it was being read",
    );
    expect(await readArchiveManifest(target)).toMatchObject({ complete: false });
  });

  it("stops when aborted", async () => {
    const { target, ...rest } = input("a.png");
    const signal = AbortSignal.abort();
    await expect(writeArchive(target, { ...rest, signal })).rejects.toThrow(/abort/iu);
    expect(await readArchiveManifest(target)).toMatchObject({ complete: false });
  });
});
