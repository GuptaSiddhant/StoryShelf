import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ShelfApp } from "../../app-types.ts";
import { fixtureOptions } from "../__fixtures__/instance-app.ts";
import { instanceDir, recordingIo, recordRelease, tablesOf } from "../__fixtures__/instance-dir.ts";
import { adminCall, adminTokenOf } from "../admin-call.ts";
import type { BuiltInstance } from "../instance.ts";
import { runServerBin } from "../main.ts";
import { printStorageReport, problemsIn } from "./check-storage.ts";
import { schemaCheck, settingChecks } from "./doctor.ts";
import { portOf } from "./serve.ts";

async function migrated(): Promise<ReturnType<typeof instanceDir>> {
  const found = instanceDir({ afterSetup: true });
  expect(await runServerBin(["migrate", "--dir", found.dir], recordingIo(), {})).toBe(0);
  return found;
}

/** An instance whose factory writes the config file it receives to `file.json` in its data directory. */
const FILE_ECHO = `import { writeFileSync } from "node:fs";
import { defineShelfInstance } from "\${APP}";
import { fixtureOptions } from "\${FIXTURE}";
export default defineShelfInstance(async (_env, file) => {
  writeFileSync("\${DATA}/file.json", JSON.stringify(file));
  return fixtureOptions("\${DATA}");
});
`;

describe("tool commands", () => {
  it("purge runs the instance's own retention", async () => {
    const { dir } = await migrated();
    const io = recordingIo();
    expect(await runServerBin(["purge", "--dir", dir, "--ttl-days", "7"], io, {})).toBe(0);
    expect(io.stdout[0]).toBe("Removed 0 build(s), 0 branch(es) and 0 baseline(s)");
  });

  it("check-storage reports a consistent empty instance and exits 0", async () => {
    const { dir } = await migrated();
    const io = recordingIo();
    expect(await runServerBin(["check-storage", "--dir", dir, "--sample", "5"], io, {})).toBe(0);
    expect(io.stdout.at(-1)).toBe("Storage is consistent with the database.");
  });

  it("check-storage exits 1 when a snapshot's diff image is gone from storage", async () => {
    const { dir, dataDir } = await migrated();
    const { database, storage } = fixtureOptions(dataDir);
    const now = "2026-11-28T00:00:00.000Z";
    const t = database.tables;
    await database.insert(t.projects, {
      id: "p1",
      name: "P",
      slug: "p",
      createdAt: now,
      updatedAt: now,
    } as never);
    await database.insert(t.builds, {
      id: "b1",
      projectId: "p1",
      gitSha: "s",
      gitBranch: "main",
      status: "failed",
      createdAt: now,
      updatedAt: now,
    } as never);
    await database.insert(t.snapshots, {
      id: "s1",
      projectId: "p1",
      buildId: "b1",
      storyId: "a--b",
      storyName: "b",
      storyTitle: "a",
      screenshotPath: "p1/builds/b1/s1.png",
      diffPath: "p1/builds/b1/s1.diff.png",
      createdAt: now,
      updatedAt: now,
    } as never);
    await storage.write("p1/builds/b1/s1.png", Buffer.from("png"));
    const io = recordingIo();
    expect(await runServerBin(["check-storage", "--dir", dir], io, {})).toBe(1);
    expect(io.stdout).toContain("Build b1: snapshot image(s) missing");
    expect(io.stdout).not.toContain("Storage is consistent with the database.");
    await storage.write("p1/builds/b1/s1.diff.png", Buffer.from("png"));
    expect(await runServerBin(["check-storage", "--dir", dir], recordingIo(), {})).toBe(0);
  });

  it("never migrate: purge and check-storage leave an unmigrated database untouched", async () => {
    const runs = ["purge", "check-storage"].map(async (command) => {
      const { dir, dataDir } = instanceDir();
      await runServerBin([command, "--dir", dir], recordingIo(), {});
      return tablesOf(dataDir);
    });
    expect(await Promise.all(runs)).toEqual([[], []]);
  });
});

describe("admin call", () => {
  it("takes the configured token, then SHELF_ADMIN_TOKEN, else refuses", () => {
    expect(adminTokenOf({ config: { adminToken: "a" } } as never, { SHELF_ADMIN_TOKEN: "b" })).toBe(
      "a",
    );
    expect(adminTokenOf({} as never, { SHELF_ADMIN_TOKEN: "b" })).toBe("b");
    expect(() => adminTokenOf({} as never, {})).toThrow(/no admin token/u);
  });

  it("surfaces a refused call", async () => {
    const refusing = { fetch: () => new Response("no", { status: 503 }) } as unknown as ShelfApp;
    await expect(adminCall(refusing, "t", "/api/v1/admin/purge", {})).rejects.toThrow(
      /answered 503/u,
    );
  });
});

describe("storage report", () => {
  const base = {
    buildsChecked: 2,
    baselinesChecked: 1,
    builds: [],
    unreadableManifests: [],
    missingBaselineImages: 0,
    missingPreviousImages: 0,
    snapshotsChecked: 3,
    missingSnapshotImages: 0,
    buildsMissingImages: [],
    unreferencedBlobs: 4,
    sampled: false,
  };

  it("counts and prints every kind of problem", () => {
    const report = {
      ...base,
      builds: [{ buildId: "b1", missing: 2 }],
      unreadableManifests: ["b2"],
      missingBaselineImages: 1,
      missingPreviousImages: 1,
      sampled: true,
    };
    expect(problemsIn(report)).toBe(4);
    const io = recordingIo();
    printStorageReport(report, io);
    expect(io.stdout).toContain("Build b1: 2 blob(s) missing from storage");
    expect(io.stdout).toContain("Build b2: manifest unreadable");
    expect(io.stdout).toContain("Unreferenced blobs: not counted (sampled run)");
  });

  it("prints the unreferenced count of a full run", () => {
    const io = recordingIo();
    printStorageReport(base, io);
    expect(io.stdout).toContain("Unreferenced blobs: 4");
  });
});

/** A built instance whose database has no `schema_meta` row (`all` throws, as a missing table does). */
function unmigratedBuilt(health: (() => Promise<{ ok: boolean }>) | null): BuiltInstance {
  const database = {
    all: async (): Promise<never> => {
      throw new Error("no such table: schema_meta");
    },
    ...(health && { lifecycle: { health } }),
  };
  return { options: { database } } as unknown as BuiltInstance;
}

describe("doctor schema level", () => {
  it("passes a database nothing has migrated yet: the first serve migrates it", async () => {
    const check = await schemaCheck(unmigratedBuilt(async () => ({ ok: true })));
    expect(check).toEqual({
      status: "pass",
      message:
        "Schema level: no schema_meta row yet. The database will be migrated on the first `serve`, or by `storyshelf-server migrate`.",
    });
  });

  it("warns, without the driver's error, when the database is unreachable", async () => {
    const check = await schemaCheck(
      unmigratedBuilt(async () => {
        throw new Error("connect ECONNREFUSED postgres://user:secret@db.internal");
      }),
    );
    expect(check).toEqual({
      status: "warn",
      message: "Schema level: unknown, because the database is unreachable",
    });
    expect(check.message).not.toContain("secret");
  });

  it("warns when the health probe reports the database closed", async () => {
    const check = await schemaCheck(unmigratedBuilt(async () => ({ ok: false })));
    expect(check.status).toBe("warn");
  });

  it("warns when the driver has no health probe, since it cannot tell the two apart", async () => {
    const check = await schemaCheck(unmigratedBuilt(null));
    expect(check.status).toBe("warn");
  });
});

describe("doctor", () => {
  it("does not migrate, and says the database will be migrated by the first serve", async () => {
    const { dir, dataDir } = instanceDir({ afterSetup: true });
    const io = recordingIo();
    expect(await runServerBin(["doctor", "--dir", dir], io, {})).toBe(0);
    const text = io.stdout.join("\n");
    expect(text).toContain("The instance factory built its options and the app");
    expect(text).toContain("✓ Schema level: no schema_meta row yet");
    // A real SQLite instance: nothing was created. A job consumer would have needed `capture_jobs`.
    expect(tablesOf(dataDir)).toEqual([]);
  });

  it("reports the level a migration recorded", async () => {
    const { dir, dataDir } = await migrated();
    recordRelease(dataDir, "0.14.0");
    const io = recordingIo();
    expect(await runServerBin(["doctor", "--dir", dir], io, {})).toBe(0);
    expect(io.stdout.join("\n")).toContain("✓ Schema level: migrated by release 0.14.0");
  });

  it("reports a failing factory instead of throwing", async () => {
    const source = `import { defineShelfInstance } from ${JSON.stringify(new URL("../../index.tsx", import.meta.url).pathname)};
export default defineShelfInstance(async () => { throw new Error("SHELF_SECRET is too short"); });
`;
    const io = recordingIo();
    expect(await runServerBin(["doctor", "--dir", instanceDir({ source }).dir], io, {})).toBe(1);
    expect(io.stdout.join("\n")).toContain(
      "✗ The instance factory failed: SHELF_SECRET is too short",
    );
  });

  it("names a missing peer and its install line, and still reports the installed packages", async () => {
    const { dir } = instanceDir({ source: 'import "@libsql/client";\nexport default 1;\n' });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { "@storyshelf/core": "0.14.0" } }),
    );
    mkdirSync(join(dir, "node_modules/@storyshelf/core"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules/@storyshelf/core/package.json"),
      JSON.stringify({ name: "@storyshelf/core", version: "0.14.0" }),
    );
    const io = recordingIo();
    expect(await runServerBin(["doctor", "--dir", dir], io, {})).toBe(1);
    const text = io.stdout.join("\n");
    expect(text).toContain("✓ One copy of @storyshelf/core is installed");
    expect(text).toContain("✗ ");
    expect(text).toContain('Install it: npm install @libsql/client@"^0.18.0"');
  });

  it("fails on mixed @storyshelf versions before importing the instance", async () => {
    const { dir } = instanceDir();
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        dependencies: { "@storyshelf/core": "0.14.0", "@storyshelf/db": "0.13.0" },
      }),
    );
    for (const [name, version] of [
      ["core", "0.14.0"],
      ["db", "0.13.0"],
    ] as const) {
      mkdirSync(join(dir, `node_modules/@storyshelf/${name}`), { recursive: true });
      writeFileSync(
        join(dir, `node_modules/@storyshelf/${name}/package.json`),
        JSON.stringify({ name: `@storyshelf/${name}`, version }),
      );
    }
    const io = recordingIo();
    expect(await runServerBin(["doctor", "--dir", dir], io, {})).toBe(1);
    expect(io.stdout.join("\n")).toContain("✗ Mixed @storyshelf/* versions");
  });

  it("fails when there is no instance module", async () => {
    const io = recordingIo();
    expect(await runServerBin(["doctor", "--dir", "/nonexistent-dir"], io, {})).toBe(1);
    expect(io.stdout[0]).toContain("✗");
  });

  it("reports a valid config file and hands it to the factory", async () => {
    const { dir, dataDir } = instanceDir({ source: FILE_ECHO });
    writeFileSync(join(dir, "storyshelf.server.jsonc"), '{ "capture": { "concurrency": 3 }, }');
    const io = recordingIo();
    expect(await runServerBin(["doctor", "--dir", dir], io, {})).toBe(0);
    expect(io.stdout).toContain(`✓ Config file is valid (${join(dir, "storyshelf.server.jsonc")})`);
    expect(readFileSync(join(dataDir, "file.json"), "utf8")).toBe('{"capture":{"concurrency":3}}');
  });

  it("fails a refused config file by key path and does not run the factory", async () => {
    const { dir, dataDir } = instanceDir({ source: FILE_ECHO });
    const io = recordingIo();
    const env = { SHELF_SERVER_CONFIG_JSON: '{ "capture": { "concurrency": "sentinel-7c1f" } }' };
    expect(await runServerBin(["doctor", "--dir", dir], io, env)).toBe(1);
    const text = io.stdout.join("\n");
    expect(text).toContain("✗ The server config file (SHELF_SERVER_CONFIG_JSON) refuses boot:");
    expect(text).toContain("capture.concurrency: invalid value");
    expect(text).toContain(
      "! The instance factory was not run, because the config file refuses boot",
    );
    expect(text).not.toContain("sentinel-7c1f");
    expect(existsSync(join(dataDir, "file.json"))).toBe(false);
  });

  it("settingChecks pass when both are set", () => {
    const checks = settingChecks({ SHELF_PUBLIC_BASE_URL: "https://x" }, "t");
    expect(checks.every((check) => check.status === "pass")).toBe(true);
  });
});

describe("serve port", () => {
  it("prefers the flag, then PORT, then 3000", () => {
    expect(portOf({ port: 1 }, { PORT: "2" })).toBe(1);
    expect(portOf({}, { PORT: "2" })).toBe(2);
    expect(portOf({}, {})).toBe(3000);
  });
});
