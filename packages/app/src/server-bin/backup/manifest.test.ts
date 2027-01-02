import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  encodeManifest,
  MANIFEST_MEMBER_BYTES,
  parseManifest,
  readArchiveManifest,
  type ManifestFacts,
} from "./manifest.ts";

const FACTS: ManifestFacts = {
  complete: true,
  createdAt: "2027-01-02T03:04:05.678Z",
  storyshelfVersion: "1.2.3",
  schemaRelease: "1.2.3",
  database: { bytes: 4096 },
  storage: { files: 2, bytes: 10 },
};

function fileOf(content: Buffer | string): string {
  const file = join(mkdtempSync(join(tmpdir(), "storyshelf-manifest-")), "a.tar.gz");
  writeFileSync(file, content);
  return file;
}

/** A manifest's text with `change` applied. */
function text(change: object): string {
  return JSON.stringify({ format: "storyshelf-backup", formatVersion: 1, ...FACTS, ...change });
}

describe("backup manifest", () => {
  it("has one length whatever it says, so the real one can replace the placeholder", () => {
    const largest = encodeManifest({
      ...FACTS,
      complete: false,
      storyshelfVersion: "100.200.300-beta.1",
      database: { bytes: Number.MAX_SAFE_INTEGER },
      storage: { files: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER },
    });
    expect(largest.length).toBe(MANIFEST_MEMBER_BYTES);
    expect(encodeManifest({ ...FACTS, schemaRelease: null }).length).toBe(MANIFEST_MEMBER_BYTES);
  });

  it("is read back from the start of a file", async () => {
    const file = fileOf(Buffer.concat([encodeManifest(FACTS), Buffer.from("the rest")]));
    expect(await readArchiveManifest(file)).toEqual({
      format: "storyshelf-backup",
      formatVersion: 1,
      ...FACTS,
    });
  });

  it("refuses a file that is not a backup, or is cut short", async () => {
    const member = encodeManifest(FACTS);
    const files = ["", "plain text", member.subarray(0, member.length - 9)].map((c) => fileOf(c));
    for (const file of files) {
      // oxlint-disable-next-line no-await-in-loop -- one assertion each
      await expect(readArchiveManifest(file)).rejects.toThrow("not a StoryShelf backup");
    }
  });

  it("refuses another format, a newer format version and missing or negative counts", () => {
    expect(() => parseManifest(text({ format: "x" }))).toThrow("not a StoryShelf backup");
    expect(() => parseManifest(text({ formatVersion: 2 }))).toThrow("format 2 is not supported");
    expect(() => parseManifest(text({ storage: { files: 1 } }))).toThrow("damaged");
    expect(() => parseManifest(text({ database: { bytes: -1 } }))).toThrow("damaged");
    expect(() => parseManifest("null")).toThrow("not a StoryShelf backup");
  });
});
