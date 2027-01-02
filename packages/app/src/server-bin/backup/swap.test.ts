import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import type * as PromisesModule from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { restoreMarker } from "../../restore-marker.ts";
import { swapData, type SwapPlan } from "./swap.ts";

/**
 * Calls that fail: a rename whose target ends with one of `renames`, every `link`, or the one change
 * to the file system that `countdown` reaches 0 at.
 */
const broken = vi.hoisted(() => ({ renames: [] as string[], link: false, countdown: -1 }));

/** Count one change to the file system, and fail the one `countdown` names. */
function step(): void {
  broken.countdown -= 1;
  if (broken.countdown === -1) throw new Error("the disk failed");
}

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof PromisesModule>();
  return {
    ...actual,
    mkdir: async (...args: Parameters<typeof actual.mkdir>) => {
      step();
      return await actual.mkdir(...args);
    },
    rename: async (from: string, to: string) => {
      step();
      if (broken.renames.some((end) => to.endsWith(end))) throw new Error(`no rename to ${to}`);
      await actual.rename(from, to);
    },
    link: async (from: string, to: string) => {
      if (!broken.link) step();
      if (broken.link) throw new Error("no hard links here");
      await actual.link(from, to);
    },
  };
});

afterEach(() => {
  broken.renames = [];
  broken.link = false;
  broken.countdown = -1;
});

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Every file under `dir` with its contents. */
function tree(dir: string): Record<string, string> {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true });
  return Object.fromEntries(
    files
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path.slice(dir.length + 1), readFileSync(path, "utf8")]),
  );
}

/** Old data in `data/` (and `db/`), new data in `staged/`. */
function plan(): SwapPlan & { root: string } {
  const root = mkdtempSync(join(tmpdir(), "storyshelf-swap-"));
  write(join(root, "data/p1/a"), "old a");
  write(join(root, "data/p2/b"), "old b");
  write(join(root, "data/.env"), "mine");
  write(join(root, "db/shelf.db"), "old db");
  write(join(root, "staged/p1/a"), "new a");
  write(join(root, "staged/p3/c"), "new c");
  write(join(root, "staged.db"), "new db");
  return {
    root,
    location: { storage: join(root, "data"), database: join(root, "db/shelf.db") },
    staged: { storage: join(root, "staged"), database: join(root, "staged.db") },
    oldDirectories: ["p1", "p2"],
    newDirectories: ["p1", "p3"],
    keepDatabase: true,
    asideName: ".old",
  };
}

const SWAPPED = {
  "data/.env": "mine",
  "data/p1/a": "new a",
  "data/p3/c": "new c",
  "data/.old/p1/a": "old a",
  "data/.old/p2/b": "old b",
  "db/shelf.db": "new db",
  "db/.old/shelf.db": "old db",
};

describe("swapData", () => {
  it("moves the new data in and keeps all of the old", async () => {
    const { root, ...swap } = plan();
    expect(await swapData(swap)).toEqual([join(root, "data/.old"), join(root, "db/.old")]);
    expect(tree(root)).toEqual(SWAPPED);
  });

  it("does the same on a file system without hard links", async () => {
    broken.link = true;
    const { root, ...swap } = plan();
    await swapData(swap);
    expect(tree(root)).toEqual(SWAPPED);
  });

  it.each([
    ["an old directory moves aside", ".old/p2"],
    ["a new directory moves in", "data/p3"],
    ["the database is replaced", "db/shelf.db"],
  ])("puts everything back when it fails as %s", async (_case, target) => {
    const { root, ...swap } = plan();
    const before = tree(root);
    broken.renames = [target];
    await expect(swapData(swap)).rejects.toThrow(/no rename to .*The old data is back in place$/u);
    expect(tree(root)).toEqual(before);
    expect(existsSync(join(root, "data/.old"))).toBe(false);
    expect(existsSync(join(root, "db/.old"))).toBe(false);
  });

  it.each([
    ["with", false, 8],
    ["without", true, 8],
  ])("puts everything back at every step, %s hard links", async (_case, noLinks, steps) => {
    for (let at = 0; at < steps; at += 1) {
      const { root, ...swap } = plan();
      const before = tree(root);
      broken.link = noLinks;
      broken.countdown = at;
      // oxlint-disable-next-line no-await-in-loop -- one failing step at a time
      const outcome = await swapData(swap).then(
        () => "swapped",
        (error: unknown) => (error as Error).message,
      );
      // Only a failed hard link is not a failure: the file is moved instead.
      const linkFailed = !noLinks && outcome === "swapped";
      if (linkFailed) expect(tree(root)).toEqual(SWAPPED);
      else {
        expect(outcome).toBe("the disk failed. The old data is back in place");
        expect(tree(root)).toEqual(before);
      }
    }
    // And no step was missed: past the last one, nothing fails.
    const { root, ...swap } = plan();
    broken.link = noLinks;
    broken.countdown = steps;
    await swapData(swap);
    expect(tree(root)).toEqual(SWAPPED);
  });

  it("refuses to replace a database that still has a log", async () => {
    const { root, ...swap } = plan();
    write(join(root, "db/shelf.db-wal"), "log");
    const before = tree(root);
    await expect(swapData(swap)).rejects.toThrow(/shelf\.db-wal is still there/u);
    expect(tree(root)).toEqual(before);
  });

  it("says what to move by hand when the old data cannot be put back, and loses none of it", async () => {
    const { root, ...swap } = plan();
    // The first move is allowed, its way back is not.
    broken.renames = ["data/p3", "data/p2"];
    await expect(swapData(swap)).rejects.toThrow(
      `Do not start the server; first, in this order: move ${join(root, "data/.old/p2")} back to ${join(root, "data/p2")}; delete ${restoreMarker(swap.location.database)}`,
    );
    expect(existsSync(restoreMarker(swap.location.database))).toBe(true);
    expect(tree(root)).toMatchObject({
      "data/p1/a": "old a",
      "data/.old/p2/b": "old b",
      "db/shelf.db": "old db",
    });
  });
});
