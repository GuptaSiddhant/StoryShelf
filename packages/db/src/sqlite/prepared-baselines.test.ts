import { createShelfLogger } from "@storyshelf/core/logger";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { prepareBaselineReferences } from "./build-reference-lifecycle.ts";
import { createSqliteDatabase } from "./index.ts";
import { planPreparation } from "./prepared-baselines.ts";
import { schema } from "./schema/index.ts";

const now = "2026-01-01T00:00:00.000Z";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Case {
  id: string;
  sourceBuildId?: string;
  snapshotId?: string;
}

/** A migrated database with projects `p` and `q`, builds, snapshots, the given baselines and pins. */
async function seeded(
  baselines: Case[],
  pins: [owner: string, build: string][],
  options: { tombstone?: boolean } = {},
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "storyshelf-prepared-"));
  dirs.push(dir);
  const path = join(dir, "seed.sqlite");
  const db = createSqliteDatabase(path);
  try {
    await db.lifecycle?.setup({ config: {}, logger: createShelfLogger({ level: "silent" }) });
    for (const id of ["p", "q"]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the rows exist before the next insert
      await db.insert(schema.projects, { id, name: id, slug: id, createdAt: now, updatedAt: now });
    }
    const builds: [string, string][] = [
      ["one", "p"],
      ["two", "p"],
      ["old", "p"],
      ["alien", "q"],
    ];
    for (const [id, projectId] of builds) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a build exists before the baseline that records it
      await db.insert(schema.builds, {
        id,
        projectId,
        gitSha: id,
        gitBranch: "main",
        createdAt: now,
        updatedAt: now,
      });
    }
    await db.insert(schema.snapshots, {
      id: "snapA",
      projectId: "p",
      buildId: "one",
      storyId: "s",
      storyName: "S",
      storyTitle: "S",
      screenshotPath: "shot",
      createdAt: now,
      updatedAt: now,
    });
    for (const row of baselines) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- insert in order
      await db.insert(schema.baselines, {
        projectId: "p",
        storyId: row.id,
        viewportName: "desktop",
        branch: "main",
        browser: "chromium",
        screenshotPath: "shot",
        createdAt: now,
        updatedAt: now,
        ...row,
      });
    }
  } finally {
    await db.lifecycle?.teardown();
  }
  const raw = new DatabaseSync(path);
  try {
    for (const [owner, build] of pins) {
      raw.prepare("INSERT INTO build_references VALUES ('p', 'baseline', ?, ?)").run(owner, build);
    }
    if (options.tombstone)
      raw.exec("UPDATE builds SET retention_state = 'deleting' WHERE id = 'old'");
  } finally {
    raw.close();
  }
  return path;
}

/** Everything preparation may change, read back through a fresh connection. */
function stateOf(path: string): unknown {
  const raw = new DatabaseSync(path);
  try {
    const all = (sql: string): unknown[] => raw.prepare(sql).all();
    return {
      baselines: all("SELECT id, source_build_id FROM baselines ORDER BY id"),
      references: all("SELECT * FROM build_references ORDER BY owner_id, build_id"),
      generations: all("SELECT * FROM build_reference_generations ORDER BY owner_id"),
    };
  } finally {
    raw.close();
  }
}

/** Run the old loop and the new path on copies of one database; both must end identically. */
async function bothWays(seed: string): Promise<{ result: unknown; state: unknown }> {
  const dir = mkdtempSync(join(tmpdir(), "storyshelf-prepared-copy-"));
  dirs.push(dir);
  const outcomes = [];
  for (const skipPrepared of [false, true]) {
    const path = join(dir, `${skipPrepared}.sqlite`);
    copyFileSync(seed, path);
    // oxlint-disable-next-line eslint/no-await-in-loop -- one copy at a time
    const result = await prepareBaselineReferences(path, undefined, { skipPrepared }).catch(
      (error: unknown) => ({ error: (error as Error).name + ": " + (error as Error).message }),
    );
    outcomes.push({ result, state: stateOf(path), path });
  }
  const [loop, set] = outcomes;
  expect(set?.result).toEqual(loop?.result);
  expect(set?.state).toEqual(loop?.state);
  return { result: set?.result, state: set?.state };
}

const everyCase: Case[] = [
  { id: "a-pinned", sourceBuildId: "one" },
  { id: "b-unpinned", sourceBuildId: "two" },
  { id: "c-extra-pin", sourceBuildId: "one" },
  { id: "d-missing", sourceBuildId: "ghost" },
  { id: "e-snapshot-only", snapshotId: "snapA" },
  { id: "f-pinned-two", sourceBuildId: "two" },
];
const everyPin: [string, string][] = [
  ["a-pinned", "one"],
  ["c-extra-pin", "one"],
  ["c-extra-pin", "two"],
  ["f-pinned-two", "two"],
  ["orphan", "one"],
];

describe("boot preparation skips baselines that are provably prepared", () => {
  it("ends exactly as the full loop does, for every kind of baseline", async () => {
    const { result } = await bothWays(await seeded(everyCase, everyPin));
    expect(result).toEqual({ protected: 4, unknown: 1, unavailable: 1 });
  });

  it("plans only the baselines the loop must visit", async () => {
    const path = await seeded(everyCase, everyPin);
    const raw = new DatabaseSync(path, { returnArrays: true });
    try {
      expect(planPreparation(raw, true)).toEqual({
        pending: ["b-unpinned", "c-extra-pin", "d-missing", "e-snapshot-only"],
        alreadyPrepared: 2,
      });
      expect(planPreparation(raw, false).pending).toHaveLength(6);
    } finally {
      raw.close();
    }
  });

  it("raises the same error for a tombstoned source", async () => {
    const seed = await seeded(
      [
        { id: "a-pinned", sourceBuildId: "one" },
        { id: "b-old", sourceBuildId: "old" },
      ],
      [
        ["a-pinned", "one"],
        ["b-old", "old"],
      ],
      { tombstone: true },
    );
    const { result } = await bothWays(seed);
    expect(result).toMatchObject({
      error: expect.stringContaining("BaselineSourceIntegrityError"),
    });
  });

  it("raises the same error for a source in another project", async () => {
    const seed = await seeded([{ id: "a-alien", sourceBuildId: "alien" }], [["a-alien", "alien"]]);
    const { result } = await bothWays(seed);
    expect(result).toMatchObject({
      error: expect.stringContaining("BaselineSourceIntegrityError"),
    });
  });

  it("changes nothing on a second boot", async () => {
    const seed = await seeded(everyCase, everyPin);
    const path = join(mkdtempSync(join(tmpdir(), "storyshelf-prepared-again-")), "again.sqlite");
    dirs.push(join(path, ".."));
    copyFileSync(seed, path);
    const first = await prepareBaselineReferences(path);
    const afterFirst = stateOf(path);
    const second = await prepareBaselineReferences(path);
    expect(stateOf(path)).toEqual(afterFirst);
    expect(second).toEqual(first);
  });
});
