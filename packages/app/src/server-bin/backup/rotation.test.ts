import { mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { encodeManifest } from "./manifest.ts";
import { archiveName, rotateArchives } from "./rotation.ts";

/** An archive as `backup` leaves it, or one whose manifest differs from that. */
function archive(createdAt: string, complete = true): Buffer {
  return encodeManifest({
    complete,
    createdAt,
    storyshelfVersion: "1.2.3",
    schemaRelease: null,
    database: { bytes: 0 },
    storage: { files: 0, bytes: 0 },
  });
}

const at = (day: number): string => `2027-01-0${day}T00:00:00.000Z`;
const nameOn = (day: number): string => archiveName(at(day));

function directory(): string {
  return mkdtempSync(join(tmpdir(), "storyshelf-rotation-"));
}

function add(dir: string, ...days: number[]): void {
  for (const day of days) writeFileSync(join(dir, nameOn(day)), archive(at(day)));
}

describe("rotateArchives", () => {
  it("keeps the newest archives and deletes the older ones", async () => {
    const dir = directory();
    add(dir, 1, 2, 3, 4);
    expect(await rotateArchives(dir, 2, nameOn(4))).toEqual([nameOn(2), nameOn(1)]);
    expect(readdirSync(dir).toSorted()).toEqual([nameOn(3), nameOn(4)]);
  });

  it("never deletes the archive just written, even when others claim to be newer", async () => {
    const dir = directory();
    add(dir, 1, 8, 9);
    expect(await rotateArchives(dir, 1, nameOn(1))).toEqual([nameOn(9), nameOn(8)]);
    expect(readdirSync(dir)).toEqual([nameOn(1)]);
  });

  it("never deletes, or counts, a file it did not write", async () => {
    const dir = directory();
    add(dir, 5, 6);
    const foreign = {
      // Our name, but not our contents, an unfinished archive, or another time in the manifest.
      [nameOn(1)]: "someone else's file",
      [nameOn(2)]: archive(at(2), false),
      [nameOn(3)]: archive(at(4)),
      // Our contents under a name the operator chose.
      "before-upgrade.tar.gz": archive(at(1)),
      [`${nameOn(4)}.keep`]: archive(at(4)),
      [`copy-${nameOn(4)}`]: archive(at(4)),
    };
    for (const [name, content] of Object.entries(foreign)) writeFileSync(join(dir, name), content);
    mkdirSync(join(dir, nameOn(7)));
    symlinkSync(join(dir, nameOn(5)), join(dir, nameOn(8)));

    expect(await rotateArchives(dir, 1, nameOn(6))).toEqual([nameOn(5)]);
    expect(readdirSync(dir).toSorted()).toEqual(
      [...Object.keys(foreign), nameOn(6), nameOn(7), nameOn(8)].toSorted(),
    );
  });
});
