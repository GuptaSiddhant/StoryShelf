import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import { rawZip } from "./raw-zip.ts";

const DEFLATED = "deflated ".repeat(50);
const SYMLINK = 0o120_777;

describe("rawZip", () => {
  it("writes stored and deflated entries a zip reader reads back", () => {
    const bytes = rawZip([
      { name: "a.txt", data: Buffer.from("stored") },
      { name: "b/c.txt", data: Buffer.from(DEFLATED), deflate: true },
    ]);
    const zip = new AdmZip(bytes);
    expect(zip.readFile("a.txt")?.toString()).toBe("stored");
    expect(zip.readFile("b/c.txt")?.toString()).toBe(DEFLATED);
  });

  it("keeps a name and a mode exactly as given", () => {
    const name = String.raw`x\y`;
    const zip = new AdmZip(rawZip([{ name, data: Buffer.from("/etc"), mode: SYMLINK }]));
    const [entry] = zip.getEntries();
    expect(entry?.entryName).toBe(name);
    expect(Math.floor((entry?.attr ?? 0) / 0x1_00_00)).toBe(SYMLINK);
  });

  it("writes the declared size instead of the real one", () => {
    const zip = rawZip([{ name: "a", data: Buffer.from("four"), declaredSize: 1 }]);
    expect(zip.readUInt32LE(22)).toBe(1);
  });
});
