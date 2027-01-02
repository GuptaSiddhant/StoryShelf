import AdmZip from "adm-zip";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
  writeSync,
  closeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
// The bin and the instance module import these on demand. Imported here, the app's source graph is
// transformed when the file is collected, not on the first test's timeout.
import "../__fixtures__/instance-app.ts";
import "./migrate.ts";
import "./backup.ts";
import "./check-storage.ts";
import "./restore.ts";
import { instanceDir, recordingIo } from "../__fixtures__/instance-dir.ts";
import {
  spawnBin,
  startServerProcess,
  type RunningServer,
} from "../__fixtures__/server-process.ts";
import { lockDatabase } from "../backup/database-lock.ts";
import { encodeManifest, readArchiveManifest } from "../backup/manifest.ts";
import { tarEnd, tarFileHeader, tarPadding } from "../backup/tar-format.ts";
import { runServerBin } from "../main.ts";

// A source run reports 0.0.0, which has no schema level; pin a release so archives carry one.
vi.mock("../../package-version.ts", () => ({ packageVersion: () => "1.2.3" }));

const NOW = "2027-01-02T00:00:00.000Z";

type Run = ReturnType<typeof recordingIo> & { code: number };

async function run(command: string, dir: string, ...args: string[]): Promise<Run> {
  const io = recordingIo();
  const code = await runServerBin([command, "--dir", dir, ...args], io, {});
  return Object.assign(io, { code });
}

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function sql(dataDir: string, statement: string, ...values: string[]): unknown[] {
  const db = new DatabaseSync(join(dataDir, "shelf.db"));
  try {
    return db.prepare(statement).all(...values);
  } finally {
    db.close();
  }
}

/** An instance that keeps its database in a directory of its own, `db/`, inside the storage directory. */
const NESTED = `import { defineShelfInstance } from "\${APP}";
import { fixtureOptions } from "\${FIXTURE}";
export default defineShelfInstance(async () => fixtureOptions("\${DATA}", "db/shelf.db"));
`;

/** An instance without tables; `nested` keeps its database in `db/`. */
function emptyInstance(nested = false): { dir: string; dataDir: string } {
  const found = instanceDir(nested ? { source: NESTED } : {});
  if (nested) mkdirSync(join(found.dataDir, "db"));
  return found;
}

/** A migrated instance with one project, named and stored after `id`. */
async function instance(id: string, nested = false): Promise<{ dir: string; dataDir: string }> {
  const found = emptyInstance(nested);
  expect((await run("migrate", found.dir)).code).toBe(0);
  sql(
    nested ? join(found.dataDir, "db") : found.dataDir,
    "INSERT INTO projects (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    id,
    id,
    id,
    NOW,
    NOW,
  );
  write(join(found.dataDir, `${id}/content/a.png`), `${id} image`);
  write(join(found.dataDir, "content/shared"), `${id} shared`);
  return found;
}

/** An archive of `dir` in a directory of its own. */
async function backup(dir: string): Promise<string> {
  const out = join(realpathSync(mkdtempSync(join(tmpdir(), "storyshelf-out-"))), "a.tar.gz");
  const result = await run("backup", dir, "--out", out);
  expect([result.code, result.stderr]).toEqual([0, []]);
  return out;
}

/** What an instance holds: its project ids and its files. The database's own files are left out. */
function contents(dataDir: string): unknown {
  const files = readdirSync(dataDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith("shelf.db"))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [path.slice(dataDir.length + 1), readFileSync(path, "utf8")]);
  return {
    top: readdirSync(dataDir)
      .filter((name) => !name.startsWith("shelf.db"))
      .toSorted(),
    files: Object.fromEntries(files) as Record<string, string>,
    projects: sql(dataDir, "SELECT id FROM projects"),
  };
}

const replacedIn = (dataDir: string): string[] =>
  readdirSync(dataDir).filter((name) => name.startsWith(".storyshelf-"));

/** The old instance's project and files, wherever in the data directory they are now. */
function oldDataIn(dataDir: string): string[] {
  const files = readdirSync(dataDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const images = files
    .filter((path) => /(?:a\.png|shared)$/u.test(path) && !path.includes(".storyshelf-restore-"))
    .map((path) => readFileSync(path, "utf8"));
  const projects = files
    .filter((path) => path.endsWith("/shelf.db"))
    .flatMap((path) => sql(dirname(path), "SELECT id FROM projects") as { id: string }[])
    .map(({ id }) => id);
  const old = [...projects, ...images].filter((value) => value.startsWith("p2"));
  return [...new Set(old)].toSorted();
}

/** A module that kills its process instead of making rename number `at`. */
function killAtRename(dir: string, at: number): string {
  const file = join(dir, "kill.mjs");
  const source = `import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
const { rename } = fs;
let left = ${at};
fs.rename = async (from, to) => {
  if (left === 0) process.kill(process.pid, "SIGKILL");
  left -= 1;
  await rename(from, to);
};
syncBuiltinESMExports();
`;
  write(file, source);
  return file;
}

const MARKER = ".storyshelf-restoring-shelf.db";

/** What a half-restored instance answers: writers refuse with one line, readers say it and go on. */
async function expectRefused(dir: string, dataDir: string): Promise<void> {
  const line = expect.stringMatching(
    /A restore did not finish \(.*\.storyshelf-restoring-shelf\.db exists\)\. .*restore --from <file> --force.*backup-restore/u,
  );
  const out = join(mkdtempSync(join(tmpdir(), "storyshelf-out-")), "a.tar.gz");
  for (const [command, ...args] of [
    ["serve", "--port", "39117"],
    ["migrate"],
    ["purge"],
    ["backup", "--out", out],
    ["invite", "a@example.com"],
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one command at a time over the same instance
    const result = await run(command ?? "", dir, ...args);
    expect([command, result.code, result.stderr[0]]).toEqual([command, 1, line]);
  }
  expect(existsSync(out)).toBe(false);
  expect((await run("check-storage", dir)).stderr[0]).toEqual(line);
  expect((await run("doctor", dir)).stdout).toContainEqual(line);
  expect(existsSync(join(dataDir, MARKER))).toBe(true);
}

/** The guide's way back from a killed restore, then the marker by hand. */
function goBackByHand(dataDir: string): void {
  const aside = readdirSync(dataDir).find((name) => name.startsWith(".storyshelf-replaced-"));
  const from = aside === undefined ? undefined : join(dataDir, aside);
  for (const name of from === undefined ? [] : readdirSync(from)) {
    const old = join(from as string, name);
    // Before its rename the database has two names (a hard link): the live one is already the old one.
    if (name === "shelf.db" && statSync(old).ino === statSync(join(dataDir, name)).ino) continue;
    rmSync(join(dataDir, name), { recursive: true, force: true });
    renameSync(old, join(dataDir, name));
  }
  rmSync(join(dataDir, MARKER));
}

/** One tar member; `type` and `link` make it something else than a file. */
function member(name: string, body = "x", type = "0", link = ""): Buffer {
  const content = Buffer.from(body);
  const header = tarFileHeader({ name, size: content.length, mtimeMs: 0 });
  const block = header.length - 512;
  header.write(type, block + 156);
  header.write(link, block + 157);
  return Buffer.concat([resum(header, block), content, tarPadding(content.length)]);
}

/** A pax record of `text`, shorter than 98 bytes. */
function record(text: string): string {
  return `${text.length + 4} ${text}\n`;
}

/** Make the checksum of the header block at `start` right again. */
function resum(header: Buffer, start: number): Buffer {
  header.fill(" ", start + 148, start + 156);
  let sum = 0;
  for (const byte of header.subarray(start, start + 512)) sum += byte;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, start + 148);
  return header;
}

/** Why each of the archives below is refused. */
const REFUSALS: Record<string, string> = {
  absolute: "not a place",
  "absolute below storage": "not a place",
  "parent directory": "not a place",
  backslashes: "not a place",
  "drive letter": "not a place",
  "control character": "not a place",
  duplicate: "EEXIST",
  "second database": "not a place",
  symlink: "not a regular file",
  "hard link": "not a regular file",
  device: "not a regular file",
  directory: "not a regular file",
  "pax path beside another name": "headers of a file disagree",
  "pax size beside another size": "headers of a file disagree",
  "pax path said twice": "one thing twice",
  "two pax headers": "headers of a file disagree",
  "oversized pax header": "header is too long",
  "pax link": "does not write",
  "more files than it says": "more stored files",
  "gzip bomb": "goes on after its end",
  "no end": "ends too early",
  "data after the end": "goes on after its end",
};

/** Archives that are right but for one thing, made from the good one's database; name to file. */
function hostileArchives(good: string): Record<string, string> {
  const tar = gunzipSync(readFileSync(good));
  const databaseAt = tar.indexOf("database.sqlite\0");
  const databaseEnd =
    databaseAt +
    512 +
    Number.parseInt(tar.toString("latin1", databaseAt + 124, databaseAt + 135), 8);
  const head = tar.subarray(0, databaseEnd);
  const gigabyte = 1024 ** 3;
  const pax = (records: string): Buffer => member("pax-header", records, "x");
  const long = "l".repeat(150);
  const bodies: Record<string, Buffer[]> = {
    // The control: made the same way, with nothing wrong.
    harmless: [member("storage/p1/x"), member(`storage/p1/${long}`)],
    absolute: [member("/p1/x")],
    "absolute below storage": [member("storage//p1/x")],
    "parent directory": [member("storage/p1/../../../x")],
    backslashes: [member("storage/p1/..\\..\\x")],
    "drive letter": [member("storage/C:/x")],
    "control character": [member("storage/p1/\u001B[2Jx")],
    duplicate: [member("storage/p1/x"), member("storage/p1/x")],
    "second database": [member("database.sqlite")],
    symlink: [member("storage/p1/x", "", "2", "/etc")],
    "hard link": [member("storage/p1/x", "", "1", "/etc/passwd")],
    device: [member("storage/p1/x", "", "3")],
    directory: [member("storage/p1/x", "", "5")],
    "pax path beside another name": [pax(record("path=storage/p1/y")), member("storage/p1/x")],
    "pax size beside another size": [pax(record("size=10")), member("storage/p1/x")],
    "pax path said twice": [pax(record("path=storage/p1/y").repeat(2)), member("pax-file")],
    "two pax headers": [
      pax(record("size=10")),
      pax(record("path=storage/p1/y")),
      member("pax-file", ""),
    ],
    "oversized pax header": [pax("x".repeat(70_000)), member("storage/p1/x")],
    "pax link": [pax(record("linkpath=/etc/")), member("storage/p1/x")],
    "more files than it says": [
      member("storage/p1/x"),
      member(`storage/p1/${long}`),
      member("storage/p1/z"),
    ],
    "gzip bomb": [member("storage/p1/x"), Buffer.alloc(gigabyte / 4)],
    "no end": [member("storage/p1/x")],
    "data after the end": [member("storage/p1/x"), tarEnd(), member("storage/p1/y")],
  };
  const out = mkdtempSync(join(tmpdir(), "storyshelf-hostile-"));
  const files = Object.entries(bodies).map(([name, body], index) => {
    const end = name === "no end" || name === "data after the end" ? [] : [tarEnd()];
    const file = join(out, `${index}.tar.gz`);
    const count = Math.min(2, body.length);
    const facts = {
      complete: true,
      createdAt: NOW,
      storyshelfVersion: "1.2.3",
      schemaRelease: "1.2.3",
      database: { bytes: databaseEnd - databaseAt - 512 },
      storage: { files: count, bytes: count },
    };
    const rest = gzipSync(
      Buffer.concat([
        head.subarray(databaseAt),
        tarPadding(databaseEnd - databaseAt),
        ...body,
        ...end,
      ]),
      { level: 1 },
    );
    writeFileSync(file, Buffer.concat([encodeManifest(facts), rest]));
    return [name, file] as const;
  });
  return Object.fromEntries(files);
}

describe("restore", () => {
  it("fills an empty instance, and says the data needs its secret", async () => {
    const source = await instance("p1");
    const archive = await backup(source.dir);
    const target = instanceDir();
    rmSync(target.dataDir, { recursive: true });

    const result = await run("restore", target.dir, "--from", archive);

    expect([result.code, result.stderr]).toEqual([0, []]);
    expect(result.stdout[0]).toMatch(
      /^Restored the backup of .* \(release 1\.2\.3\): .* 2 stored/u,
    );
    expect(result.stdout[1]).toContain("SHELF_SECRET");
    expect(result.stdout.at(-1)).toBe("Storage is consistent with the database.");
    expect(contents(target.dataDir)).toEqual(contents(source.dataDir));
    expect(replacedIn(target.dataDir)).toEqual([]);
    expect(statSync(join(target.dataDir, "shelf.db")).mode.toString(8)).toBe("100600");
  });

  it("refuses an instance with data, and with --force keeps the old data aside", async () => {
    const archive = await backup((await instance("p1")).dir);
    const target = await instance("p2");
    write(join(target.dataDir, ".env"), "mine");
    const before = contents(target.dataDir);

    const refused = await run("restore", target.dir, "--from", archive);
    expect([refused.code, refused.stderr[0]]).toEqual([1, expect.stringMatching(/data already/u)]);
    expect(contents(target.dataDir)).toEqual(before);

    const forced = await run("restore", target.dir, "--from", archive, "--force");
    expect([forced.code, forced.stderr]).toEqual([0, []]);
    expect(sql(target.dataDir, "SELECT id FROM projects")).toEqual([{ id: "p1" }]);
    const [aside = ""] = replacedIn(target.dataDir);
    expect(
      readdirSync(target.dataDir)
        .filter((name) => !name.startsWith("shelf.db-"))
        .toSorted(),
    ).toEqual([".env", aside, "content", "p1", "shelf.db"].toSorted());
    expect(forced.stdout[1]).toContain(join(target.dataDir, aside));
    // The old instance is whole in there.
    expect(contents(join(target.dataDir, aside))).toMatchObject({
      files: { "p2/content/a.png": "p2 image", "content/shared": "p2 shared" },
      projects: [{ id: "p2" }],
    });
  });

  it("refuses storage with files even when the database is empty", async () => {
    const archive = await backup((await instance("p1")).dir);
    const target = instanceDir();
    write(join(target.dataDir, "content/shared"), "precious");
    const { code, stderr } = await run("restore", target.dir, "--from", archive);
    expect([code, stderr[0]]).toEqual([1, expect.stringMatching(/data already: .*content/u)]);
    expect(readFileSync(join(target.dataDir, "content/shared"), "utf8")).toBe("precious");
  });

  it("restores from an archive kept in the data directory, and leaves it there", async () => {
    const { dir, dataDir } = await instance("p1");
    mkdirSync(join(dataDir, "backups"));
    const archive = join(dataDir, "backups/a.tar.gz");
    expect((await run("backup", dir, "--out", archive)).code).toBe(0);
    write(join(dataDir, "p1/content/later.png"), "later");
    expect((await run("restore", dir, "--from", archive, "--force")).code).toBe(0);
    expect(existsSync(archive)).toBe(true);
    expect(readdirSync(join(dataDir, "p1/content"))).toEqual(["a.png"]);
  });

  it("keeps a database in a directory of the storage directory out of storage", async () => {
    const source = await instance("p1", true);
    // Says nothing about `db`, and does not pack it.
    const archive = await backup(source.dir);
    const names = gunzipSync(readFileSync(archive)).toString("latin1");
    expect(names).toContain("storage/content/shared");
    expect(names).not.toContain("storage/db");

    const empty = emptyInstance(true);
    write(join(empty.dataDir, "db/notes.txt"), "mine");
    const filled = await run("restore", empty.dir, "--from", archive);
    expect([filled.code, filled.stderr]).toEqual([0, []]);
    expect(sql(join(empty.dataDir, "db"), "SELECT id FROM projects")).toEqual([{ id: "p1" }]);
    expect(readFileSync(join(empty.dataDir, "p1/content/a.png"), "utf8")).toBe("p1 image");

    const target = await instance("p2", true);
    write(join(target.dataDir, "db/notes.txt"), "mine");
    const refused = await run("restore", target.dir, "--from", archive);
    expect([refused.code, refused.stderr[0]]).toEqual([1, expect.stringMatching(/data already/u)]);
    const forced = await run("restore", target.dir, "--from", archive, "--force");
    expect([forced.code, forced.stderr]).toEqual([0, []]);
    expect(sql(join(target.dataDir, "db"), "SELECT id FROM projects")).toEqual([{ id: "p1" }]);
    expect(readFileSync(join(target.dataDir, "db/notes.txt"), "utf8")).toBe("mine");
    expect(readFileSync(join(target.dataDir, "content/shared"), "utf8")).toBe("p1 shared");
    expect(existsSync(join(target.dataDir, "p2"))).toBe(false);
    // The old halves are each beside where they were, and both are named.
    const [aside = ""] = replacedIn(target.dataDir);
    expect(replacedIn(join(target.dataDir, "db"))).toEqual([aside]);
    const said = forced.stdout.join("\n");
    expect(said).toContain(join(target.dataDir, aside));
    expect(said).toContain(join(target.dataDir, "db", aside));
    expect(oldDataIn(target.dataDir)).toEqual(["p2", "p2 image", "p2 shared"]);
  });

  it("refuses an archive whose stored directory has the name of the database's", async () => {
    const source = await instance("p1");
    write(join(source.dataDir, "db/x"), "someone's");
    const archive = join(mkdtempSync(join(tmpdir(), "storyshelf-out-")), "a.tar.gz");
    expect((await run("backup", source.dir, "--out", archive)).code).toBe(0);
    const target = await instance("p2", true);
    const before = oldDataIn(target.dataDir);
    const { code, stderr } = await run("restore", target.dir, "--from", archive, "--force");
    expect([code, stderr[0]]).toEqual([1, expect.stringMatching(/"?db"? would replace/u)]);
    expect(replacedIn(target.dataDir)).toEqual([]);
    expect(replacedIn(join(target.dataDir, "db"))).toEqual([]);
    expect(oldDataIn(target.dataDir)).toEqual(before);
    expect(sql(join(target.dataDir, "db"), "SELECT id FROM projects")).toEqual([{ id: "p2" }]);
  });

  it("leaves the old data in place when it fails half-way", async () => {
    const archive = await backup((await instance("p1")).dir);
    const target = await instance("p2");
    const before = contents(target.dataDir);

    // While it unpacks: the archive ends too early.
    const short = `${archive}.short`;
    cpSync(archive, short);
    truncateSync(short, statSync(archive).size - 20);
    const cut = await run("restore", target.dir, "--from", short, "--force");
    expect(cut.code).toBe(1);
    expect(contents(target.dataDir)).toEqual(before);

    // While it swaps: a file of the operator's is where a directory has to go.
    write(join(target.dataDir, "p1"), "mine");
    const blocked = await run("restore", target.dir, "--from", archive, "--force");
    expect([blocked.code, blocked.stderr[0]]).toEqual([
      1,
      expect.stringMatching(/The old data is back in place$/u),
    ]);
    rmSync(join(target.dataDir, "p1"));
    expect(contents(target.dataDir)).toEqual(before);
  });

  it("refuses a schema this release cannot run, also when only the database says so", async () => {
    const source = await instance("p1");
    const target = instanceDir();
    const at = async (version: string): Promise<string> => {
      sql(source.dataDir, "UPDATE schema_meta SET version = ?", version);
      return await backup(source.dir);
    };

    const newer = await at("1.4.0");
    const refused = await run("restore", target.dir, "--from", newer);
    expect([refused.code, refused.stderr[0]]).toEqual([
      1,
      expect.stringMatching(/migrated by release 1\.4\.0, and this is release 1\.2\.3/u),
    ]);

    const { format: _format, formatVersion: _version, ...facts } = await readArchiveManifest(newer);
    const file = openSync(newer, "r+");
    writeSync(file, encodeManifest({ ...facts, schemaRelease: "1.2.3" }), 0, null, 0);
    closeSync(file);
    const lying = await run("restore", target.dir, "--from", newer);
    expect([lying.code, lying.stderr[0]]).toEqual([1, refused.stderr[0]]);
    expect(sql(target.dataDir, "SELECT name FROM sqlite_master")).toEqual([]);

    // One minor ahead runs (ADR 0053), and an older one migrates at the next boot.
    for (const version of ["1.3.0", "1.1.0"]) {
      // oxlint-disable-next-line no-await-in-loop -- one archive at a time
      const result = await run("restore", instanceDir().dir, "--from", await at(version));
      expect(result.code).toBe(0);
    }
  });

  it("says so when an older database cannot be checked before it is migrated", async () => {
    const source = await instance("p1");
    sql(source.dataDir, "UPDATE schema_meta SET version = '1.1.0'");
    sql(source.dataDir, "ALTER TABLE builds DROP COLUMN test_results");
    const archive = await backup(source.dir);
    const target = instanceDir();
    const result = await run("restore", target.dir, "--from", archive);
    expect(result.code).toBe(0);
    expect(result.stderr).toEqual([expect.stringMatching(/needs a migrated database\. Migrate/u)]);
    expect(result.stdout).toContain(
      "The database is as release 1.1.0 left it: restore does not migrate. storyshelf-server migrate does, and so does serve when it starts.",
    );
    // Not touched: the schema and its level are the archive's.
    expect(sql(target.dataDir, "SELECT version FROM schema_meta")).toEqual([{ version: "1.1.0" }]);
    expect((await run("migrate", target.dir)).code).toBe(0);
    expect((await run("check-storage", target.dir)).code).toBe(0);
  });

  it("exits 1 when the restored database names files that are missing", async () => {
    const source = await instance("p1");
    sql(
      source.dataDir,
      "INSERT INTO baselines (id, project_id, story_id, branch, screenshot_path, created_at, updated_at) VALUES ('x', 'p1', 's', 'main', 'p1/content/gone.png', ?, ?)",
      NOW,
      NOW,
    );
    const archive = await backup(source.dir);
    const result = await run("restore", instanceDir().dir, "--from", archive);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("Baseline images missing: 1 (previous images: 0)");
  });

  it("refuses other adapters, something that is no archive, and a missing one", async () => {
    const archive = await backup((await instance("p1")).dir);
    const cloud = instanceDir({
      source: `import { defineShelfInstance } from "\${APP}";
import { fixtureOptions } from "\${FIXTURE}";
export default defineShelfInstance(async () => {
  const options = fixtureOptions("\${DATA}");
  return { ...options, storage: { ...options.storage, localDirectory: undefined, metadata: { ...options.storage.metadata, name: "S3", kind: "s3" } } };
});
`,
    });
    const other = await run("restore", cloud.dir, "--from", archive);
    expect([other.code, other.stderr]).toEqual([1, [expect.stringContaining("backup-restore/")]]);

    write(`${archive}.txt`, "not an archive");
    const { dir } = instanceDir();
    const text = await run("restore", dir, "--from", `${archive}.txt`);
    expect([text.code, text.stderr[0]]).toEqual([1, expect.stringMatching(/not a StoryShelf/u)]);
    expect((await run("restore", dir, "--from", `${archive}.nope`)).code).toBe(1);
  });

  it("leaves the old data untouched whatever a hostile archive holds", async () => {
    const good = await backup((await instance("p1")).dir);
    const target = await instance("p2");
    const before = contents(target.dataDir);
    const { harmless = "", ...hostile } = hostileArchives(good);
    for (const [name, archive] of Object.entries(hostile)) {
      // oxlint-disable-next-line no-await-in-loop -- one archive at a time over the same instance
      const { code, stderr } = await run("restore", target.dir, "--from", archive, "--force");
      expect([name, code, stderr[0]]).toEqual([
        name,
        1,
        expect.stringContaining(REFUSALS[name] ?? "a reason"),
      ]);
      expect([name, contents(target.dataDir)]).toEqual([name, before]);
    }
    expect((await run("restore", target.dir, "--from", harmless, "--force")).code).toBe(0);
  });

  it("leaves an instance that refuses to start when killed in the swap, with two ways out", async () => {
    const archive = await backup((await instance("p1")).dir);
    // Old `content` and `p2` move out, new `content` and `p1` move in, then the database.
    const targets: { dir: string; dataDir: string }[] = [];
    // oxlint-disable-next-line no-await-in-loop -- one instance at a time in this process
    while (targets.length < 5) targets.push(await instance("p2"));
    const killed = targets.map(async ({ dir, dataDir }, at) => {
      const child = spawnBin(
        ["restore", "--dir", dir, "--from", archive, "--force"],
        killAtRename(dir, at),
      );
      child.stdout?.resume();
      child.stderr?.resume();
      const [, signal] = (await once(child, "exit")) as [number | null, string | null];
      expect(signal).toBe("SIGKILL");
      return { dir, dataDir };
    });
    for (const { dir, dataDir } of await Promise.all(killed)) {
      expect(oldDataIn(dataDir)).toEqual(["p2", "p2 image", "p2 shared"]);
      // oxlint-disable-next-line no-await-in-loop -- as below
      await expectRefused(dir, dataDir);
      const half = mkdtempSync(join(tmpdir(), "storyshelf-half-"));
      cpSync(dataDir, half, { recursive: true, verbatimSymlinks: true });

      // oxlint-disable-next-line no-await-in-loop -- one instance at a time in this process
      const again = await run("restore", dir, "--from", archive, "--force");
      expect([again.code, again.stderr]).toEqual([0, []]);
      expect(sql(dataDir, "SELECT id FROM projects")).toEqual([{ id: "p1" }]);
      expect(readFileSync(join(dataDir, "content/shared"), "utf8")).toBe("p1 shared");
      expect(oldDataIn(dataDir)).toEqual(["p2", "p2 image", "p2 shared"]);
      expect(existsSync(join(dataDir, MARKER))).toBe(false);
      // oxlint-disable-next-line no-await-in-loop -- one server at a time
      await (await startServerProcess(dir)).stop();

      rmSync(dataDir, { recursive: true });
      cpSync(half, dataDir, { recursive: true, verbatimSymlinks: true });
      goBackByHand(dataDir);
      // oxlint-disable-next-line no-await-in-loop -- one server at a time
      await (await startServerProcess(dir)).stop();
      expect(sql(dataDir, "SELECT id FROM projects")).toEqual([{ id: "p2" }]);
      expect(readFileSync(join(dataDir, "content/shared"), "utf8")).toBe("p2 shared");
      expect(readFileSync(join(dataDir, "p2/content/a.png"), "utf8")).toBe("p2 image");
    }
  }, 90_000);

  it("keeps the marker of a killed restore when the next one fails", async () => {
    const archive = await backup((await instance("p1")).dir);
    const { dir, dataDir } = await instance("p2");
    write(join(dataDir, MARKER), "");
    write(join(dataDir, "p1"), "mine");
    const blocked = await run("restore", dir, "--from", archive, "--force");
    expect([blocked.code, blocked.stderr[0]]).toEqual([
      1,
      expect.stringMatching(/The old data is back in place$/u),
    ]);
    expect(existsSync(join(dataDir, MARKER))).toBe(true);
  });

  it("says what to do about a damaged database", async () => {
    const archive = await backup((await instance("p1")).dir);
    const { dir, dataDir } = instanceDir();
    write(join(dataDir, "shelf.db"), "garbage ".repeat(1000));
    const { code, stderr } = await run("restore", dir, "--from", archive, "--force");
    expect([code, stderr[0]]).toEqual([1, expect.stringMatching(/move the file and its -wal/u)]);
    expect(readFileSync(join(dataDir, "shelf.db"), "utf8")).toMatch(/^garbage/u);
  });
});

function storybookZip(index: number): Buffer {
  const zip = new AdmZip();
  zip.addFile("iframe.html", Buffer.from(`<html><body>storybook ${index}</body></html>`));
  zip.addFile("index.json", Buffer.from(JSON.stringify({ v: 5, entries: {} })));
  return zip.toBuffer();
}

async function api<T>(server: RunningServer, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(new URL(path, server.url), init);
  expect(response.ok, `${path}: ${response.status}`).toBe(true);
  return (await response.json()) as T;
}

/** Upload a Storybook the way the CLI does; returns the build's id. */
async function upload(server: RunningServer, index: number): Promise<string> {
  const created = await api<{ build: { id: string }; uploadUrl: string }>(
    server,
    "/api/v1/projects/demo/builds",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ gitSha: String(index).padStart(7, "0"), gitBranch: `b${index}` }),
    },
  );
  const sent = await fetch(new URL(created.uploadUrl, server.url), {
    method: "PUT",
    headers: { "content-type": "application/zip" },
    body: new Uint8Array(storybookZip(index)),
  });
  expect(sent.ok).toBe(true);
  return created.build.id;
}

describe("backup and restore of a running server", () => {
  it("brings back the same builds, baselines and Storybooks, taken while builds were written", async () => {
    const source = instanceDir();
    const target = instanceDir();
    const live = await startServerProcess(source.dir);
    const project = await api<{ id: string }>(live, "/api/v1/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Demo", slug: "demo" }),
    });
    write(join(source.dataDir, `${project.id}/content/base.png`), "baseline image");
    sql(
      source.dataDir,
      "INSERT INTO baselines (id, project_id, story_id, branch, screenshot_path, created_at, updated_at) VALUES ('base', ?, 's', 'main', ?, ?, ?)",
      project.id,
      `${project.id}/content/base.png`,
      NOW,
      NOW,
    );
    const done: string[] = [];
    const uploads = { stop: false };
    const client = (async () => {
      // oxlint-disable-next-line no-await-in-loop -- a busy project: one upload after another
      while (!uploads.stop) done.push(await upload(live, done.length));
    })();
    await expect.poll(() => done.length, { timeout: 20_000 }).toBeGreaterThan(3);
    const settled = [...done];
    const archive = await backup(source.dir);
    await expect.poll(() => done.length).toBeGreaterThan(settled.length);

    // The same server is still up: restoring over it is refused, whatever the flags.
    const refused = await run("restore", source.dir, "--from", archive, "--force");
    expect([refused.code, refused.stderr[0]]).toEqual([
      1,
      expect.stringMatching(/Another process has .*shelf\.db open\. Stop the server/u),
    ]);
    uploads.stop = true;
    await client;

    const restored = await run("restore", target.dir, "--from", archive);
    expect([restored.code, restored.stderr]).toEqual([0, []]);
    expect(restored.stdout).toContain("Storage is consistent with the database.");

    const back = await startServerProcess(target.dir);
    for (const id of settled) {
      const path = `/api/v1/projects/demo/builds/${id}`;
      // oxlint-disable-next-line no-await-in-loop -- one build at a time
      expect(await api(back, path)).toEqual(await api(live, path));
      // oxlint-disable-next-line no-await-in-loop -- as above
      const pages = await Promise.all(
        [live, back].map(async ({ url }) => {
          const response = await fetch(new URL(`/_/${id}/iframe.html`, url));
          return [response.status, await response.text()];
        }),
      );
      expect(pages[0]?.[0]).toBe(200);
      expect(pages[1]).toEqual(pages[0]);
    }
    await live.stop();
    await back.stop();
    const baselines = "SELECT * FROM baselines";
    expect(sql(target.dataDir, baselines)).toEqual(sql(source.dataDir, baselines));
    expect((await run("check-storage", target.dir)).code).toBe(0);
    // And over the instance it came from, now that it is stopped.
    expect((await run("restore", source.dir, "--from", archive, "--force")).code).toBe(0);
  }, 90_000);

  it("keeps a server from starting while it runs", async () => {
    const { dir, dataDir } = await instance("p1");
    // What `restore` holds from before it unpacks until after the swap.
    const lock = lockDatabase(join(dataDir, "shelf.db"));
    await expect(startServerProcess(dir)).rejects.toThrow("database is locked");
    lock.release();
    const server = await startServerProcess(dir);
    await server.stop();
  }, 30_000);

  it("can restore over a server that was killed", async () => {
    const source = await instance("p1");
    const archive = await backup(source.dir);
    const server = await startServerProcess(source.dir);
    await server.stop("SIGKILL");
    expect((await run("restore", source.dir, "--from", archive, "--force")).code).toBe(0);
  }, 30_000);
});

describe("restore of a large archive", () => {
  it("streams, and an interrupt leaves the old data in place", async () => {
    const source = await instance("p1");
    write(join(source.dataDir, "content/large"), "");
    truncateSync(join(source.dataDir, "content/large"), 1024 ** 3);
    const archive = await backup(source.dir);
    const target = await instance("p2");
    const before = contents(target.dataDir);

    const child = spawnBin(["restore", "--dir", target.dir, "--from", archive, "--force"]);
    const errors: string[] = [];
    child.stderr?.on("data", (chunk: Buffer) => errors.push(chunk.toString()));
    child.stdout?.resume();
    const unpacked = (): number => {
      const staging = readdirSync(target.dataDir)
        .filter((name) => name.startsWith(".storyshelf-restore-"))
        .map((name) => join(target.dataDir, name, "content/large"))
        .find((path) => existsSync(path));
      return staging === undefined ? 0 : statSync(staging).size;
    };
    await expect.poll(unpacked, { timeout: 20_000, interval: 5 }).toBeGreaterThan(0);
    child.kill("SIGTERM");
    const [code] = (await once(child, "exit")) as [number | null];
    expect([code, errors.join("")]).toEqual([1, expect.stringMatching(/interrupted by SIGTERM/u)]);
    expect(contents(target.dataDir)).toEqual(before);

    const probe = { peak: 0, samples: 0 };
    const start = process.memoryUsage().rss;
    const timer = setInterval(() => {
      probe.samples += 1;
      probe.peak = Math.max(probe.peak, process.memoryUsage().rss - start);
    }, 20);
    const result = await run("restore", target.dir, "--from", archive, "--force");
    clearInterval(timer);
    expect(result.code).toBe(0);
    expect(statSync(join(target.dataDir, "content/large")).size).toBe(1024 ** 3);
    // That it ran at all: RSS need not grow over the baseline when memory is reused.
    expect(probe.samples).toBeGreaterThan(0);
    expect(probe.peak).toBeLessThan(400 * 1024 ** 2);
    // A real gigabyte, unlike the sparse original.
    rmSync(target.dir, { recursive: true });
  }, 90_000);
});
