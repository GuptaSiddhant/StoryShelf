import { makeStorage } from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import { failureReason, isStoredObject, migrateStorage, migrationReport } from "./migrate.ts";

function seeded() {
  const from = makeStorage();
  const to = makeStorage();
  const files: Record<string, string> = {
    "p1/content/aa.png": "png-a",
    "p1/builds/b1/storybook/index.json": "{}",
    "p1/baselines/x.png": "png-x",
    "shelf.db": "sqlite",
    "shelf.db-wal": "wal",
    "shelf.db-shm": "shm",
    ".storyshelf-scratch/job1/file": "scratch",
    "p1/content/.aa.png.0f3c.tmp": "half-written",
  };
  for (const [key, text] of Object.entries(files)) {
    from.objects.set(key, Buffer.from(text));
  }
  return { from, to };
}

describe("isStoredObject", () => {
  it.each([
    ["p1/content/aa.png", true],
    ["p1/builds/b1/shelf.db.txt", true],
    ["shelf.db", false],
    ["shelf.db-wal", false],
    ["shelf.db-shm", false],
    [".storyshelf-scratch/x/y", false],
    ["p1/content/.aa.png.uuid.tmp", false],
  ])("%s -> %s", (key, expected) => {
    expect(isStoredObject(key)).toBe(expected);
  });
});

describe("migrateStorage", () => {
  it("copies the stored objects under the same keys, and leaves the database and scratch files", async () => {
    const { from, to } = seeded();
    const result = await migrateStorage(from.storage, to.storage);
    expect(result.copied.toSorted()).toEqual([
      "p1/baselines/x.png",
      "p1/builds/b1/storybook/index.json",
      "p1/content/aa.png",
    ]);
    expect(result.ignored).toHaveLength(5);
    expect([...to.objects.keys()].toSorted()).toEqual(result.copied.toSorted());
    expect(to.objects.get("p1/content/aa.png")?.toString()).toBe("png-a");
    expect(from.objects.size).toBe(8);
  });

  it("is idempotent and resumes: an existing key is skipped, not rewritten", async () => {
    const { from, to } = seeded();
    to.objects.set("p1/content/aa.png", Buffer.from("already-there"));
    const first = await migrateStorage(from.storage, to.storage);
    expect(first.skipped).toEqual(["p1/content/aa.png"]);
    expect(first.copied).toHaveLength(2);
    expect(to.objects.get("p1/content/aa.png")?.toString()).toBe("already-there");
    const again = await migrateStorage(from.storage, to.storage);
    expect(again.copied).toEqual([]);
    expect(again.skipped).toHaveLength(3);
  });

  it("writes nothing on a dry run, but reports what it would copy", async () => {
    const { from, to } = seeded();
    const result = await migrateStorage(from.storage, to.storage, { dryRun: true });
    expect(result.copied).toHaveLength(3);
    expect(to.objects.size).toBe(0);
  });

  it("copies nothing from an empty volume", async () => {
    const result = await migrateStorage(makeStorage().storage, makeStorage().storage);
    expect(result).toEqual({ copied: [], skipped: [], ignored: [], failed: [] });
  });

  it("records a key whose check fails and carries on with the rest", async () => {
    const { from, to } = seeded();
    const timedOut = Object.assign(new Error("Unknown"), {
      name: "Unknown",
      $metadata: { httpStatusCode: 408 },
    });
    const exists = to.storage.exists.bind(to.storage);
    to.storage.exists = async (key: string): Promise<boolean> => {
      if (key === "p1/builds/b1/storybook/index.json") throw timedOut;
      return await exists(key);
    };
    const result = await migrateStorage(from.storage, to.storage, { dryRun: true });
    expect(result.failed).toEqual([
      { key: "p1/builds/b1/storybook/index.json", reason: "HTTP 408" },
    ]);
    expect(result.copied.toSorted()).toEqual(["p1/baselines/x.png", "p1/content/aa.png"]);
  });
});

describe("failureReason", () => {
  it.each([
    ["an S3 answer", { $metadata: { httpStatusCode: 408 } }, "HTTP 408"],
    ["an error with no status", new TypeError("fetch failed"), "TypeError"],
    ["a thrown string", "boom", "unknown"],
    ["null", null, "unknown"],
  ])("names %s", (_label, error, expected) => {
    expect(failureReason(error)).toBe(expected);
  });
});

describe("migrationReport", () => {
  it("prints the counts, one line per failed key, and exits 1 when a key failed", async () => {
    const { from, to } = seeded();
    const exists = to.storage.exists.bind(to.storage);
    to.storage.exists = async (key: string): Promise<boolean> => {
      if (key === "p1/baselines/x.png") {
        throw Object.assign(new Error("Unknown"), { $metadata: { httpStatusCode: 408 } });
      }
      return await exists(key);
    };
    const result = await migrateStorage(from.storage, to.storage);
    const report = migrationReport(result, false, "https://fly.storage.tigris.dev");
    expect(report.exitCode).toBe(1);
    expect(report.lines).toEqual([
      JSON.stringify({
        dryRun: false,
        copied: 2,
        skipped: 0,
        ignored: 5,
        failed: 1,
        endpointOrigin: "https://fly.storage.tigris.dev",
      }),
      JSON.stringify({ failed: "p1/baselines/x.png", reason: "HTTP 408" }),
    ]);
    expect(to.objects.has("p1/content/aa.png")).toBe(true);
  });

  it("prints only the counts and exits 0 when every key was checked", async () => {
    const { from, to } = seeded();
    const result = await migrateStorage(from.storage, to.storage, { dryRun: true });
    const report = migrationReport(result, true, null);
    expect(report).toEqual({
      lines: [
        JSON.stringify({
          dryRun: true,
          copied: 3,
          skipped: 0,
          ignored: 5,
          failed: 0,
          endpointOrigin: null,
        }),
      ],
      exitCode: 0,
    });
  });
});
