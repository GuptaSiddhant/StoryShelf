import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TAR_BLOCK, tarEnd, tarFileHeader, tarPadding } from "./tar-format.ts";

/** What the system's `tar` lists for an archive of `name` holding `body`. */
function listed(name: string, body: string): { verbose: string; contents: string } {
  const file = join(mkdtempSync(join(tmpdir(), "storyshelf-tar-")), "a.tar");
  const content = Buffer.from(body);
  const header = tarFileHeader({ name, size: content.length, mtimeMs: 1_800_000_000_000 });
  writeFileSync(file, Buffer.concat([header, content, tarPadding(content.length), tarEnd()]));
  const tar = (...args: string[]): string =>
    execFileSync("tar", [...args, "-f", file], {
      encoding: "utf8",
      env: { ...process.env, TZ: "UTC" },
    });
  return { verbose: tar("--quoting-style=literal", "-tv"), contents: tar("-xO") };
}

describe("tar format", () => {
  it.each([
    ["a short name", "storage/p1/a.png"],
    ["exactly 100 bytes", "a".repeat(100)],
    ["101 bytes", "b".repeat(101)],
    ["a deep path", `storage/${"directory/".repeat(40)}story.png`],
    ["a name that is not ASCII", "storage/p1/baselines/größe/ストーリー.png"],
  ])("is read by the system's tar: %s", (_case, name) => {
    const { verbose, contents } = listed(name, "hello");
    expect(verbose.trim().endsWith(` ${name}`)).toBe(true);
    expect(verbose).toMatch(/^-rw------- .* 5 2027-01-15/u);
    expect(contents).toBe("hello");
  });

  it("keeps a size of 8 GiB or more in a pax header", () => {
    const size = 0o77777777777 + 1;
    const header = tarFileHeader({ name: "database.sqlite", size, mtimeMs: 0 });
    expect(header.length).toBe(3 * TAR_BLOCK);
    expect(header.toString("latin1", TAR_BLOCK)).toMatch(/^19 size=8589934592\n/u);
  });

  it("pads to whole blocks", () => {
    expect([0, 1, 511, 512, 513].map((size) => tarPadding(size).length)).toEqual([
      0, 511, 1, 0, 511,
    ]);
  });
});
