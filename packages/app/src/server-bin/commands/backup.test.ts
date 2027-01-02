import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// The bin and the instance module import these on demand. Imported here, the app's source graph is
// transformed when the file is collected, not on the first test's timeout.
import "./migrate.ts";
import { fixtureOptions } from "../__fixtures__/instance-app.ts";
import { instanceDir, recordingIo, recordRelease } from "../__fixtures__/instance-dir.ts";
import { readArchiveManifest } from "../backup/manifest.ts";
import { runServerBin } from "../main.ts";
import { humanBytes } from "./backup.ts";

const NOW = "2027-01-02T00:00:00.000Z";

/** A migrated instance with a project, and an empty directory for its archives. */
async function instance(source?: string): Promise<{ dir: string; dataDir: string; out: string }> {
  const found = instanceDir(source === undefined ? {} : { source });
  expect(await runServerBin(["migrate", "--dir", found.dir], recordingIo(), {})).toBe(0);
  const db = new DatabaseSync(join(found.dataDir, "shelf.db"));
  db.prepare(
    "INSERT INTO projects (id, name, slug, created_at, updated_at) VALUES ('p1', 'P', 'p', ?, ?)",
  ).run(NOW, NOW);
  db.close();
  return { ...found, out: realpathSync(mkdtempSync(join(tmpdir(), "storyshelf-out-"))) };
}

/** Write a stored object under the data directory. */
function store(dataDir: string, key: string, content: string | Buffer = key): void {
  mkdirSync(join(dataDir, key, ".."), { recursive: true });
  writeFileSync(join(dataDir, key), content);
}

async function backup(
  dir: string,
  ...args: string[]
): Promise<ReturnType<typeof recordingIo> & { code: number }> {
  const io = recordingIo();
  const code = await runServerBin(["backup", "--dir", dir, ...args], io, {});
  return Object.assign(io, { code });
}

/** Unpack an archive with the system's `tar`, as an operator could. */
function unpack(archive: string): { dir: string; entries: string[] } {
  const dir = mkdtempSync(join(tmpdir(), "storyshelf-unpacked-"));
  const entries = execFileSync("tar", ["-xzvf", archive, "-C", dir], { encoding: "utf8" });
  return { dir, entries: entries.trim().split("\n") };
}

describe("backup", () => {
  it("writes one private archive that any tar reads, and leaves nothing else behind", async () => {
    const { dir, dataDir, out } = await instance();
    recordRelease(dataDir, "1.2.3");
    store(dataDir, "content/abc", "blob");
    store(dataDir, `p1/builds/b1/storybook/${"deep/".repeat(30)}größe.js`, "js");
    store(dataDir, "p1/empty.png", "");
    const target = join(out, "shelf.tar.gz");

    const result = await backup(dir, "--out", target);

    expect([result.code, result.stderr]).toEqual([0, []]);
    expect(result.stdout[0]).toBe(`Backup written: ${target}`);
    expect(readdirSync(out)).toEqual(["shelf.tar.gz"]);
    expect(statSync(target).mode.toString(8)).toBe("100600");
    const { dir: unpacked, entries } = unpack(target);
    expect(entries.slice(0, 2)).toEqual(["manifest.json", "database.sqlite"]);
    expect(entries).toHaveLength(5);
    expect(
      readFileSync(
        join(unpacked, `storage/p1/builds/b1/storybook/${"deep/".repeat(30)}größe.js`),
        "utf8",
      ),
    ).toBe("js");
    const manifest = JSON.parse(readFileSync(join(unpacked, "manifest.json"), "utf8")) as object;
    expect(manifest).toMatchObject({
      format: "storyshelf-backup",
      formatVersion: 1,
      complete: true,
      schemaRelease: "1.2.3",
      database: { bytes: statSync(join(unpacked, "database.sqlite")).size },
      storage: { files: 3, bytes: 6 },
    });
    const db = new DatabaseSync(join(unpacked, "database.sqlite"), { readOnly: true });
    expect(db.prepare("SELECT id FROM projects").all()).toEqual([{ id: "p1" }]);
    db.close();
  });

  it("leaves out what is not storage, names the unexpected, and never packs a secret or itself", async () => {
    const { dir, dataDir } = await instance();
    store(dataDir, "content/abc");
    store(dataDir, ".env", "SHELF_SECRET=do-not-pack-me");
    store(dataDir, "notes.txt");
    store(dataDir, ".storyshelf-scratch/p1/b1/job/index.html");
    store(dataDir, "p1/.a.png.0b0e0f5c-7a53-4a3b-9df1-0d5b6a3c1e2f.tmp");
    store(dataDir, "backups/storyshelf-backup-20260101T000000000Z.tar.gz");

    const result = await backup(dir, "--out", join(dataDir, "backups/now.tar.gz"));

    expect(result.code).toBe(0);
    expect(result.stderr).toEqual([
      "Not in the archive, because they are not StoryShelf storage: .env, notes.txt",
    ]);
    const { entries } = unpack(join(dataDir, "backups/now.tar.gz"));
    expect(entries).toEqual(["manifest.json", "database.sqlite", "storage/content/abc"]);
  });

  it("archives a directory it does not know, and names it", async () => {
    const { dir, dataDir, out } = await instance();
    store(dataDir, "p1/content/a.png");
    store(dataDir, "derived/published-gzip/x.gz");
    store(dataDir, "old-backups/shelf.tar.gz");
    const { code, stderr } = await backup(dir, "--out", out);
    expect([code, stderr]).toEqual([
      0,
      [expect.stringMatching(/no project in the database has this id: old-backups\. /u)],
    ]);
    const { entries } = unpack(join(out, readdirSync(out)[0] ?? ""));
    expect(entries).toContain("storage/old-backups/shelf.tar.gz");
  });

  it("refuses a stored file whose name no archive can hold", async () => {
    const { dir, dataDir, out } = await instance();
    store(dataDir, "p1/content/a\nb");
    const { code, stderr } = await backup(dir, "--out", out);
    expect([code, stderr[0]]).toEqual([
      1,
      expect.stringContaining(String.raw`"p1/content/a\nb" has a`),
    ]);
    expect(readdirSync(out)).toEqual([]);
  });

  it("rotates with --keep, and only after the new archive is in place", async () => {
    const { dir, dataDir, out } = await instance();
    store(out, "mine.tar.gz");
    await backup(dir, "--out", out, "--keep", "2");
    await backup(dir, "--out", out, "--keep", "2");
    const before = readdirSync(out).filter((name) => name !== "mine.tar.gz");
    expect(before).toHaveLength(2);

    // A backup that fails rotates nothing.
    symlinkSync("/etc", join(dataDir, "linked"));
    const failed = await backup(dir, "--out", out, "--keep", "1");
    expect(failed.code).toBe(1);
    expect(failed.stderr[0]).toMatch(/linked is not a regular file or directory/u);
    expect(readdirSync(out).filter((name) => name !== "mine.tar.gz")).toEqual(before);
  });

  it("refuses a target that exists, a missing directory, and one inside stored objects", async () => {
    const { dir, dataDir, out } = await instance();
    store(out, "taken.tar.gz", "precious");
    store(dataDir, "p1/content/a.png");
    const refusals = [
      [["--out", join(out, "taken.tar.gz")], /already exists/u],
      [["--out", join(out, "missing/a.tar.gz")], /does not exist/u],
      [["--out", `${join(out, "missing")}/`], /does not exist/u],
      [["--out", join(out, "a.tar.gz"), "--keep", "2"], /--keep needs --out to be/u],
      [["--out", join(dataDir, "p1/content/b.tar.gz")], /inside "p1", a directory of stored/u],
    ] as const;
    for (const [args, message] of refusals) {
      // oxlint-disable-next-line no-await-in-loop -- one refusal at a time
      const { code, stderr } = await backup(dir, ...args);
      expect([code, stderr[0]]).toEqual([1, expect.stringMatching(message)]);
    }
    expect(readFileSync(join(out, "taken.tar.gz"), "utf8")).toBe("precious");
    expect(readdirSync(out)).toEqual(["taken.tar.gz"]);
    expect(readdirSync(join(dataDir, "p1/content"))).toEqual(["a.png"]);
  });

  it("refuses a database among stored objects, which it would have to leave out", async () => {
    const { dir, dataDir } = instanceDir({
      source: `import { defineShelfInstance } from "\${APP}";
import { fixtureOptions } from "\${FIXTURE}";
export default defineShelfInstance(async () => fixtureOptions("\${DATA}", "content/shelf.db"));
`,
    });
    mkdirSync(join(dataDir, "content"));
    expect(await runServerBin(["migrate", "--dir", dir], recordingIo(), {})).toBe(0);
    const out = mkdtempSync(join(tmpdir(), "storyshelf-out-"));
    const { code, stderr } = await backup(dir, "--out", out);
    expect([code, stderr[0]]).toEqual([
      1,
      expect.stringMatching(/database is inside "content", a directory of stored objects/u),
    ]);
    expect(readdirSync(out)).toEqual([]);
  });

  it("refuses an empty database, which a wrong data directory opens as", async () => {
    const { dir } = instanceDir();
    const out = mkdtempSync(join(tmpdir(), "storyshelf-out-"));
    const { code, stderr } = await backup(dir, "--out", out);
    expect([code, stderr[0]]).toEqual([1, expect.stringMatching(/nothing to back up/u)]);
    expect(readdirSync(out)).toEqual([]);
  });

  it("refuses other adapters with one line and a non-zero exit", async () => {
    const { dir } = instanceDir({
      source: `import { defineShelfInstance } from "\${APP}";
import { fixtureOptions } from "\${FIXTURE}";
export default defineShelfInstance(async () => {
  const options = fixtureOptions("\${DATA}");
  return { ...options, storage: { ...options.storage, localDirectory: undefined, metadata: { ...options.storage.metadata, name: "S3", kind: "s3" } } };
});
`,
    });
    const { code, stderr } = await backup(dir, "--out", tmpdir());
    expect(code).toBe(1);
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toContain("https://storyshelf.dev/guides/backup-restore/");
  });

  it("takes a database and its objects that match while builds are being written", async () => {
    const { dir, dataDir, out } = await instance();
    const { database, storage } = fixtureOptions(dataDir);
    const writes = { stop: false, count: 0 };
    // As the server does: the object first, then the row that names it.
    const server = (async () => {
      while (!writes.stop) {
        const id = `b${writes.count}`;
        // oxlint-disable-next-line no-await-in-loop -- writes follow each other, as builds do
        await storage.write(`p1/builds/${id}/manifest.json`, Buffer.from(id.repeat(500)));
        // oxlint-disable-next-line no-await-in-loop -- as above
        await database.insert(database.tables.builds, {
          id,
          projectId: "p1",
          gitSha: "s",
          gitBranch: "main",
          status: "pending",
          createdAt: NOW,
          updatedAt: NOW,
        } as never);
        writes.count += 1;
      }
    })();
    await expect.poll(() => writes.count).toBeGreaterThan(50);
    const result = await backup(dir, "--out", join(out, "live.tar.gz"));
    const during = writes.count;
    await expect.poll(() => writes.count).toBeGreaterThan(during);
    writes.stop = true;
    await server;
    await database.lifecycle?.teardown();

    expect([result.code, result.stderr]).toEqual([0, []]);
    const { dir: unpacked } = unpack(join(out, "live.tar.gz"));
    const db = new DatabaseSync(join(unpacked, "database.sqlite"), { readOnly: true });
    const ids = db
      .prepare("SELECT id FROM builds")
      .all()
      .map((row) => String(row["id"]));
    db.close();
    expect(ids.length).toBeGreaterThan(50);
    for (const id of ids) {
      const file = join(unpacked, `storage/p1/builds/${id}/manifest.json`);
      expect(readFileSync(file, "utf8")).toBe(id.repeat(500));
    }
  });
});

describe("backup of a large instance", () => {
  const bin = fileURLToPath(new URL("../bin.ts", import.meta.url));

  it("streams: memory stays far below the size of the data", async () => {
    const { dir, dataDir, out } = await instance();
    store(dataDir, "content/large", "");
    truncateSync(join(dataDir, "content/large"), 1024 ** 3);
    const probe = { peak: 0, samples: 0 };
    const start = process.memoryUsage().rss;
    const timer = setInterval(() => {
      probe.samples += 1;
      probe.peak = Math.max(probe.peak, process.memoryUsage().rss - start);
    }, 20);
    const { code } = await backup(dir, "--out", join(out, "large.tar.gz"));
    clearInterval(timer);
    expect(code).toBe(0);
    expect((await readArchiveManifest(join(out, "large.tar.gz"))).storage.bytes).toBe(1024 ** 3);
    // That it ran at all: RSS need not grow over the baseline when memory is reused.
    expect(probe.samples).toBeGreaterThan(0);
    expect(probe.peak).toBeLessThan(400 * 1024 ** 2);
  }, 60_000);

  it("leaves nothing behind when it is interrupted", async () => {
    const { dir, dataDir, out } = await instance();
    store(dataDir, "content/large", "");
    truncateSync(join(dataDir, "content/large"), 64 * 1024 ** 3);
    const child = spawn(
      process.execPath,
      ["--conditions=source", bin, "backup", "--dir", dir, "--out", out, "--keep", "1"],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    const stderr: string[] = [];
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString()));
    const written = (): number => {
      const [work] = readdirSync(out);
      const file = join(out, work ?? "", "archive.tar.gz");
      return existsSync(file) ? statSync(file).size : 0;
    };
    await expect.poll(written, { timeout: 30_000 }).toBeGreaterThan(5000);
    child.kill("SIGTERM");
    const [code] = (await once(child, "exit")) as [number | null];
    expect([code, stderr.join("")]).toEqual([1, expect.stringMatching(/interrupted by SIGTERM/u)]);
    expect(readdirSync(out)).toEqual([]);
  }, 60_000);
});

describe("humanBytes", () => {
  it("picks a readable unit", () => {
    expect([0, 1023, 1024, 5 * 1024 ** 3].map((bytes) => humanBytes(bytes))).toEqual([
      "0 B",
      "1023 B",
      "1.0 KiB",
      "5.0 GiB",
    ]);
  });
});
