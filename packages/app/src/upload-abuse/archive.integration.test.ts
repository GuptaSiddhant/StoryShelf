/**
 * Abuse cases for an uploaded Storybook zip (#1653, threat model 4.1 to 4.4): every archive attack
 * goes through the real upload route and the streaming extractor, and each one is refused with a
 * 422 that fails the build, publishes nothing and writes nothing outside the extraction root.
 */
import { storybookDir } from "@storyshelf/core/utils";
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootUploads, type ShelfApp } from "./harness.ts";
import { rawZip, type RawEntry } from "./raw-zip.ts";

const INDEX = Buffer.from("<html><body>storybook</body></html>");
/** A name no real file has, so finding it anywhere means an entry escaped. */
const ESCAPED = `escaped-${randomBytes(6).toString("hex")}.txt`;
const LIMITS = { maxZipEntries: 20, maxUnzippedBytes: 64 * 1024 };

let outer = "";
const apps: ShelfApp[] = [];
beforeEach(async () => {
  outer = await mkdtemp(join(tmpdir(), "storyshelf-abuse-archive-"));
});
afterEach(async () => {
  try {
    await Promise.allSettled(apps.splice(0).map(async (app) => await app.lifecycle.teardown()));
  } finally {
    await rm(outer, { recursive: true, force: true });
  }
});

async function boot() {
  const shelf = await bootUploads({ scratchDir: join(outer, "scratch"), config: LIMITS });
  apps.push(shelf.app);
  return shelf;
}

/** Every file name under `dir`, recursively. */
async function namesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.map((entry) => entry.name);
}

/** A zip with a real Storybook page first, then the hostile entries. */
const withIndex = (...entries: RawEntry[]): Buffer =>
  rawZip([{ name: "index.html", data: INDEX }, ...entries]);
const file = (name: string, data = "pwned"): RawEntry => ({ name, data: Buffer.from(data) });

const REFUSED: [string, Buffer][] = [
  ["a `../` entry", withIndex(file(`../${ESCAPED}`))],
  ["a `../` hidden inside a directory", withIndex(file(`assets/../../${ESCAPED}`))],
  ["a deep `../` chain", withIndex(file(`${"../".repeat(12)}${ESCAPED}`))],
  ["an absolute path", withIndex(file(`/tmp/${ESCAPED}`))],
  ["a root path", withIndex(file(`/${ESCAPED}`))],
  ["a drive letter", withIndex(file(`C:/${ESCAPED}`))],
  ["a drive letter with a backslash", withIndex(file(`C:\\${ESCAPED}`))],
  ["Windows separators", withIndex(file(`..\\..\\${ESCAPED}`))],
  ["a backslash inside a directory", withIndex(file(`assets\\..\\..\\${ESCAPED}`))],
  ["a NUL in a name", withIndex(file("iframe.html\0.png"))],
  ["a `.` entry", withIndex(file("."))],
  ["a `./` directory", withIndex({ name: "./", mode: 0o40_755 })],
  ["an empty name", withIndex(file(""))],
  ["an empty segment", withIndex(file("assets//app.js"))],
  [
    "a duplicate name that would replace a page",
    withIndex(file("index.html", "<script>1</script>")),
  ],
  ["a file under an earlier file", withIndex(file("assets"), file("assets/app.js"))],
  [
    "a write through an earlier symlink entry",
    withIndex(
      { name: "assets", data: Buffer.from("/tmp"), mode: 0o120_777 },
      file(`assets/${ESCAPED}`),
    ),
  ],
  [
    "more entries than the cap",
    rawZip(
      Array.from({ length: LIMITS.maxZipEntries + 1 }, (_entry, at) => file(`f${at}.txt`, "x")),
    ),
  ],
  [
    "a ratio bomb (a small deflated entry past the byte cap)",
    withIndex({ name: "bomb.js", data: Buffer.alloc(LIMITS.maxUnzippedBytes * 16), deflate: true }),
  ],
  [
    "an entry whose headers understate its size",
    withIndex({
      name: "liar.js",
      data: Buffer.alloc(LIMITS.maxUnzippedBytes * 4),
      deflate: true,
      declaredSize: 1,
    }),
  ],
  [
    "one oversized stored entry",
    withIndex({ name: "big.bin", data: Buffer.alloc(LIMITS.maxUnzippedBytes + 1) }),
  ],
  [
    "many entries that only together pass the byte cap",
    withIndex(
      ...Array.from({ length: 5 }, (_entry, at) => ({
        name: `chunk${at}.js`,
        data: Buffer.alloc(LIMITS.maxUnzippedBytes / 4),
      })),
    ),
  ],
];

describe("an uploaded Storybook zip that attacks the extractor", () => {
  it.each(REFUSED)(
    "refuses %s with 422, fails the build and publishes nothing",
    async (_n, zip) => {
      const shelf = await boot();
      const { response, buildId } = await shelf.upload(zip);

      expect(response.status).toBe(422);
      expect(await shelf.statusOf(buildId)).toBe("failed");
      expect(shelf.objects.has(`${storybookDir(shelf.project.id, buildId)}/manifest.json`)).toBe(
        false,
      );
      expect(await namesUnder(outer)).not.toContain(ESCAPED);
    },
  );
});

describe("link and special entries", () => {
  // A zip has no hard-link entry; a Unix mode can only say symlink, device or FIFO. The extractor
  // writes every entry as a regular file, so each becomes a file that holds its own bytes.
  it.each([
    ["a symlink to a host file", 0o120_777, "/etc/passwd"],
    ["a symlink to the parent", 0o120_777, ".."],
    ["a FIFO", 0o10_644, "fifo"],
    ["a character device", 0o20_644, "char"],
    ["a block device", 0o60_644, "block"],
  ])("publishes %s as a plain file holding its own bytes", async (_name, mode, data) => {
    const shelf = await boot();
    const { response, buildId } = await shelf.upload(
      withIndex({ name: "assets/link.js", data: Buffer.from(data), mode }),
    );

    expect(response.status).toBe(202);
    const served = await shelf.send(`/_/${buildId}/assets/link.js`);
    expect(served.status).toBe(200);
    expect(await served.text()).toBe(data);
  });
});

describe("unicode names", () => {
  // Look-alike dots and direction marks are ordinary characters: they stay names inside the root,
  // served only under their exact spelling.
  it.each([
    ["a two-dot leader", "\u2025/look.js"],
    ["fullwidth dots", "\uFF0E\uFF0E/look.js"],
    ["a right-to-left override", "assets/\u202Esj.look"],
    ["a one-dot leader segment", "\u2024/look.js"],
  ])("keeps %s inside the build", async (_name, name) => {
    const shelf = await boot();
    const { response, buildId } = await shelf.upload(withIndex(file(name, "ok")));

    expect(response.status).toBe(202);
    const manifest = JSON.parse(
      shelf.objects.get(`${storybookDir(shelf.project.id, buildId)}/manifest.json`)?.toString() ??
        "{}",
    ) as Record<string, string>;
    expect(Object.keys(manifest).toSorted()).toEqual(["index.html", name].toSorted());
    const encoded = name
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    expect(await (await shelf.send(`/_/${buildId}/${encoded}`)).text()).toBe("ok");
  });
});
