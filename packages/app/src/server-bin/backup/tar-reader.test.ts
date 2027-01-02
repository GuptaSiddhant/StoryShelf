import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tarEnd, tarFileHeader, tarPadding } from "./tar-format.ts";
import { readTar } from "./tar-reader.ts";

function file(name: string, content = name): Buffer {
  const body = Buffer.from(content);
  const header = tarFileHeader({ name, size: body.length, mtimeMs: 0 });
  return Buffer.concat([header, body, tarPadding(body.length)]);
}

/** Every file of `tar`, fed to the reader in pieces of `step` bytes. */
async function read(tar: Buffer, step = 1000): Promise<Record<string, string>> {
  async function* pieces(): AsyncGenerator<Buffer> {
    for (let at = 0; at < tar.length; at += step) yield tar.subarray(at, at + step);
  }
  const found: Record<string, string> = {};
  for await (const entry of readTar(pieces())) {
    const contents: Buffer[] = [];
    for await (const chunk of entry.contents) contents.push(chunk);
    found[entry.name] = Buffer.concat(contents).toString("utf8");
  }
  return found;
}

describe("readTar", () => {
  it.each([1, 7, 512, 100_000])(
    "reads what the writer wrote, in pieces of %i bytes",
    async (step) => {
      const names = ["a", "b".repeat(100), `storage/${"deep/".repeat(60)}größe.png`];
      const tar = Buffer.concat([...names.map((name) => file(name)), file("empty", ""), tarEnd()]);
      expect(await read(tar, step)).toEqual({
        ...Object.fromEntries(names.map((name) => [name, name])),
        empty: "",
      });
    },
  );

  it("refuses a stream that ends early, wherever it ends", async () => {
    const tar = Buffer.concat([file("a", "x".repeat(700)), tarEnd()]);
    for (const length of [0, 100, 512, 600, 1212, 1536, 1600, 2048, tar.length - 1]) {
      // oxlint-disable-next-line no-await-in-loop -- one length at a time
      await expect(read(tar.subarray(0, length))).rejects.toThrow("it ends too early");
    }
  });

  it("refuses data after the end, a wrong checksum and a broken pax header", async () => {
    const good = Buffer.concat([file("a"), tarEnd()]);
    await expect(read(Buffer.concat([good, Buffer.alloc(1)]))).rejects.toThrow("after its end");
    const flipped = Buffer.from(good);
    flipped[0] = 98;
    await expect(read(flipped)).rejects.toThrow("checksum");
    const long = Buffer.concat([file("c".repeat(120)), tarEnd()]);
    for (const record of ["linkpath=/etc/x", "size=-1", "garbage"]) {
      const pax = Buffer.from(long);
      const text = ` ${record}\n`;
      pax.fill(" ", 512, 512 + 130);
      pax.write(`${text.length + 2}${text}`, 512);
      // oxlint-disable-next-line no-await-in-loop -- one record at a time
      await expect(read(pax)).rejects.toThrow(/does not write/u);
    }
  });

  it("refuses links and directories, as the system's tar writes them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "storyshelf-hostile-"));
    mkdirSync(join(dir, "folder"));
    writeFileSync(join(dir, "file"), "x");
    symlinkSync("/etc/passwd", join(dir, "symlink"));
    execFileSync("ln", [join(dir, "file"), join(dir, "hardlink")]);
    for (const names of [["symlink"], ["folder"], ["file", "hardlink"]]) {
      const args = ["--format=ustar", "-cf", "-", "-C", dir, ...names];
      const tar = execFileSync("tar", args);
      // oxlint-disable-next-line no-await-in-loop -- one kind at a time
      await expect(read(tar)).rejects.toThrow("is not a regular file");
    }
  });
});
