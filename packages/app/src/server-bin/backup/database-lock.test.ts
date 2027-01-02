import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { lockDatabase } from "./database-lock.ts";

/** A WAL database with one table. */
function database(): string {
  const file = join(mkdtempSync(join(tmpdir(), "storyshelf-lock-")), "shelf.db");
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA journal_mode = WAL; CREATE TABLE builds (id TEXT); INSERT INTO builds VALUES ('b')",
  );
  db.close();
  return file;
}

/** Another process that runs `code` with `db` open, prints, and stays idle. */
async function holder(file: string, code = ""): Promise<ChildProcess> {
  const source = `const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(${JSON.stringify(file)});
db.exec("PRAGMA journal_mode = WAL");
${code}
console.log("open");
setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ["-e", source], { stdio: ["ignore", "pipe", "ignore"] });
  await once(child.stdout, "data");
  return child;
}

describe("lockDatabase", () => {
  it.each([
    ["idle", ""],
    ["with changes still in its log", "db.exec(\"INSERT INTO builds VALUES ('c')\");"],
    ["in the middle of a write", "db.exec('BEGIN IMMEDIATE');"],
  ])("refuses while another process has the database open, %s", async (_case, code) => {
    const file = database();
    const child = await holder(file, code);
    try {
      expect(() => lockDatabase(file)).toThrow("Another process has");
    } finally {
      child.kill("SIGKILL");
    }
  });

  it("locks after a server was killed, and keeps what was in its log", async () => {
    const file = database();
    const child = await holder(file, "db.exec(\"INSERT INTO builds VALUES ('c')\");");
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
    expect(existsSync(`${file}-wal`)).toBe(true);

    const lock = lockDatabase(file);
    expect(lock.hasTables).toBe(true);
    expect(existsSync(`${file}-wal`)).toBe(false);
    lock.release();
    lock.release();
    const db = new DatabaseSync(file, { readOnly: true });
    expect(db.prepare("SELECT id FROM builds").all()).toEqual([{ id: "b" }, { id: "c" }]);
    db.close();
  });

  it("keeps a server from starting while it is held", () => {
    const file = database();
    const lock = lockDatabase(file);
    const server = new DatabaseSync(file);
    expect(() => {
      server.exec("PRAGMA journal_mode = WAL");
    }).toThrow("database is locked");
    lock.release();
    server.exec("PRAGMA journal_mode = WAL");
    server.close();
  });

  it("refuses a database outside WAL mode, and a file that is not one", () => {
    const file = database();
    const db = new DatabaseSync(file);
    db.exec("PRAGMA journal_mode = DELETE");
    db.close();
    expect(() => lockDatabase(file)).toThrow("not in WAL mode");
    writeFileSync(file, "garbage ".repeat(1000));
    expect(() => lockDatabase(file)).toThrow("not a database");
  });
});
