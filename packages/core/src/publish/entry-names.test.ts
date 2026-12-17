import { describe, expect, it } from "vitest";
import { EntryNames } from "./entry-names.ts";
import { ZipInvalidError } from "./invalid-zip.ts";

/** Claim each `[path, directory]` in order; the message of the first refusal, or null. */
function firstRefusal(entries: readonly (readonly [string, boolean])[]): string | null {
  const names = new EntryNames();
  for (const [path, directory] of entries) {
    const refusal = names.claim(path, directory);
    if (refusal) {
      expect(refusal).toBeInstanceOf(ZipInvalidError);
      return refusal.message;
    }
  }
  return null;
}

describe("EntryNames", () => {
  it("accepts a Storybook's usual tree, directories before and after their files", () => {
    expect(
      firstRefusal([
        ["assets/", true],
        ["assets/app.js", false],
        ["index.html", false],
        [".nojekyll", false],
        ["sb-addons/a/b.js", false],
        ["sb-addons/", true],
      ]),
    ).toBeNull();
  });

  it.each([
    ["a backslash", "..\\..\\evil.html"],
    ["a NUL", "a\0.html"],
    ["a `.` segment", "./index.html"],
    ["a lone `.`", "."],
    ["an empty name", ""],
    ["an empty segment", "assets//app.js"],
    ["a `..` segment", "a/../b"],
    ["an absolute path", "/etc/passwd"],
    ["a drive letter", "C:/evil"],
  ])("refuses %s", (_name, path) => {
    expect(firstRefusal([[path, false]])).toBe("Unsafe entry name in uploaded Storybook");
  });

  it("refuses a `.` directory", () => {
    expect(firstRefusal([["./", true]])).toBe("Unsafe entry name in uploaded Storybook");
  });

  it.each([
    ["the same file twice", [["a.js", false] as const, ["a.js", false] as const]],
    ["a file under an earlier file", [["a", false] as const, ["a/b", false] as const]],
    ["a file where a directory was", [["a/b", false] as const, ["a", false] as const]],
    ["a directory entry over a file", [["a", false] as const, ["a/", true] as const]],
  ])("refuses %s", (_name, entries) => {
    expect(firstRefusal(entries)).toBe("Duplicate entry name in uploaded Storybook");
  });

  it("accepts the same directory entry twice", () => {
    expect(
      firstRefusal([
        ["a/", true],
        ["a/", true],
      ]),
    ).toBeNull();
  });
});
