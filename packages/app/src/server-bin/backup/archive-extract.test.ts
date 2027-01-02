import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractArchive, storageKeyOf } from "./archive-extract.ts";
import { encodeManifest, type ManifestFacts } from "./manifest.ts";
import { tarEnd, tarFileHeader, tarPadding } from "./tar-format.ts";

function file(name: string, content: string): Buffer {
  const body = Buffer.from(content);
  const header = tarFileHeader({ name, size: body.length, mtimeMs: 0 });
  return Buffer.concat([header, body, tarPadding(body.length)]);
}

/** An archive of a 2-byte database and `files`, whose manifest is right unless `facts` says otherwise. */
function archive(files: Record<string, string>, facts: Partial<ManifestFacts> = {}): Buffer {
  const entries = Object.entries(files);
  const manifest = encodeManifest({
    complete: true,
    createdAt: "2027-01-02T00:00:00.000Z",
    storyshelfVersion: "1.2.3",
    schemaRelease: null,
    database: { bytes: 2 },
    storage: {
      files: entries.length,
      bytes: entries.reduce((sum, [, content]) => sum + content.length, 0),
    },
    ...facts,
  });
  const body = [file("database.sqlite", "db"), ...entries.map(([n, c]) => file(n, c)), tarEnd()];
  return Buffer.concat([manifest, gzipSync(Buffer.concat(body))]);
}

/** Unpack `content` into fresh staging directories inside a sandbox directory. */
function extracting(content: Buffer): { dir: string; done: Promise<unknown> } {
  const dir = mkdtempSync(join(tmpdir(), "storyshelf-extract-"));
  mkdirSync(join(dir, "stage/storage"), { recursive: true });
  writeFileSync(join(dir, "a.tar.gz"), content);
  const staging = { database: join(dir, "stage/db"), storage: join(dir, "stage/storage") };
  return { dir, done: extractArchive(join(dir, "a.tar.gz"), staging) };
}

describe("extractArchive", () => {
  it("unpacks the database and the stored files", async () => {
    const { dir, done } = extracting(
      archive({ "storage/p1/a.png": "png", "storage/content/b": "" }),
    );
    expect(await done).toMatchObject({ storyshelfVersion: "1.2.3" });
    expect(readFileSync(join(dir, "stage/db"), "utf8")).toBe("db");
    expect(readFileSync(join(dir, "stage/storage/p1/a.png"), "utf8")).toBe("png");
    expect(readFileSync(join(dir, "stage/storage/content/b"), "utf8")).toBe("");
  });

  it.each([
    "storage/../../escaped",
    "storage/p1/../../../../escaped",
    "storage//escaped",
    "storage/p1/./escaped",
    "/escaped",
    "../escaped",
    "escaped",
    "storage/loose-file",
    "storage/.storyshelf-scratch/escaped",
    "storage/lost+found/escaped",
  ])("refuses the entry %s and writes nothing outside", async (name) => {
    const { dir, done } = extracting(archive({ [name]: "x" }));
    await expect(done).rejects.toThrow("not a place for stored files");
    expect(readdirSync(dir).toSorted()).toEqual(["a.tar.gz", "stage"]);
    expect(readdirSync(join(dir, "stage/storage"))).toEqual([]);
    expect(existsSync("/escaped")).toBe(false);
  });

  it("refuses a file listed twice, and a file where a directory is", async () => {
    const twice = withBody(2, [file("storage/p1/a", "x"), file("storage/p1/a", "y")]);
    await expect(extracting(twice).done).rejects.toThrow("EEXIST");
    const nested = withBody(2, [file("storage/p1/a", "x"), file("storage/p1/a/b", "y")]);
    await expect(extracting(nested).done).rejects.toThrow(/ENOTDIR|EEXIST/u);
  });

  it("refuses contents that do not match the manifest, more or fewer", async () => {
    const files = { "storage/p1/a": "12345", "storage/p1/b": "12345" };
    const cases: [Partial<ManifestFacts>, RegExp][] = [
      [{ storage: { files: 1, bytes: 10 } }, /more stored files/u],
      [{ storage: { files: 2, bytes: 9 } }, /more stored files/u],
      [{ storage: { files: 3, bytes: 10 } }, /are missing/u],
      [{ storage: { files: 2, bytes: 11 } }, /are missing/u],
      [{ database: { bytes: 3 } }, /database is missing or has another size/u],
      [{ complete: false }, /never finished/u],
    ];
    for (const [facts, message] of cases) {
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      await expect(extracting(archive(files, facts)).done).rejects.toThrow(message);
    }
  });

  it("refuses an archive cut short at any point, and one with a flipped bit", async () => {
    const whole = archive({ "storage/p1/a.png": "png".repeat(2000) });
    const cuts = [0, 10, 3000, whole.length - 400, whole.length - 8, whole.length - 1];
    for (const length of cuts) {
      // oxlint-disable-next-line no-await-in-loop -- one cut at a time
      await expect(extracting(whole.subarray(0, length)).done).rejects.toThrow();
    }
    const flipped = Buffer.from(whole);
    flipped[flipped.length - 6] = (flipped.at(-6) ?? 0) + 1;
    await expect(extracting(flipped).done).rejects.toThrow(/incorrect data check/u);
  });

  it("names the key of an ordinary entry", () => {
    expect(storageKeyOf("storage/p1/builds/b1/größe.js")).toBe("p1/builds/b1/größe.js");
    expect(() => storageKeyOf("storage/p1/a\0b")).toThrow("not a place");
  });
});

/** An archive whose stored entries are `entries`, declared as `files` files of one byte each. */
function withBody(files: number, entries: Buffer[]): Buffer {
  const head = archive({}, { storage: { files, bytes: files } });
  const empty = archive({});
  const tail = gunzipSync(empty).subarray(gunzipSync(empty).length - tarEnd().length);
  const start = gunzipSync(head).subarray(0, gunzipSync(head).length - tail.length);
  return gzipSync(Buffer.concat([start, ...entries, tail]));
}
