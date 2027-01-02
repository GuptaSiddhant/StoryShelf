import { describe, expect, it } from "vitest";
import { printable, storageKeyOf } from "./storage-key.ts";

describe("storageKeyOf", () => {
  it.each(["p1/builds/b1/größe.js", "content/a b", "p1/..a/b..", "p1/ab:c"])("takes %s", (key) => {
    expect(storageKeyOf(`storage/${key}`)).toBe(key);
  });

  it.each([
    "/etc/passwd",
    "storage//etc/passwd",
    "storage/../x",
    "storage/p1/../../x",
    "storage/p1/./x",
    "storage/p1/x/",
    "storage/p1",
    "storage/",
    "storage/.ssh/x",
    "storage/lost+found/x",
    "storage/p1/..\\..\\x",
    "storage/C:/x",
    "storage/p1/c:x",
    "storage/p1/a\0b",
    "storage/p1/a\nb",
    "storage/p1/\u001B[2Jb",
    "storage/p1/\u009Bb",
    "elsewhere/p1/x",
  ])("refuses %j", (name) => {
    expect(() => storageKeyOf(name)).toThrow("not a place for stored files");
  });

  it("prints no control character of a hostile name", () => {
    expect(printable("a\u001B[2J")).toBe(String.raw`"a\u001b[2J"`);
    expect(printable("x".repeat(5000)).length).toBeLessThan(210);
  });
});
