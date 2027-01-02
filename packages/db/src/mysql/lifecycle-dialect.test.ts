/** MySQL's locks and retries as they reach the connection; that they hold is the live suite's proof. */
import { ReferenceGenerationConflict } from "@storyshelf/core/adapter/database";
import { describe, expect, it, vi } from "vitest";
import { createBuildReferenceLifecycle } from "./build-reference-lifecycle.ts";
import { mysqlLifecycle } from "./lifecycle-dialect.ts";

const owner = { projectId: "p", type: "baseline", id: "a" } as const;

/** A pool whose one connection records each statement and answers with `answer`. */
function recording(answer: (statement: string) => unknown = () => [{}]) {
  const sent: { text: string; values: unknown }[] = [];
  const connection = {
    query: vi.fn(async (statement: string, values?: unknown) => {
      const text = statement.replaceAll(/\s+/gu, " ");
      sent.push({ text, values });
      return await Promise.resolve([answer(text), []]);
    }),
    release: vi.fn(),
    destroy: vi.fn(),
  };
  return { sent, pool: { getConnection: async () => await Promise.resolve(connection) } };
}

/** The statements between `START TRANSACTION` and its end. */
function inside(sent: readonly { text: string }[]): string[] {
  return sent.map(({ text }) => text).slice(2, -1);
}

describe("the fence", () => {
  it("is created by an upsert, which locks exclusively at once, then read FOR UPDATE", async () => {
    const { sent, pool } = recording(() => [{ generation: 4 }]);
    const dialect = mysqlLifecycle(pool);
    const generation = await dialect.transaction(
      "once",
      async (tx) => await dialect.lockFence(tx, owner),
    );
    expect(generation).toBe(4);
    expect(inside(sent)).toEqual([
      "INSERT INTO build_reference_generations (project_id, owner_type, owner_id, generation) VALUES (?, ?, ?, 0) ON DUPLICATE KEY UPDATE generation = generation",
      "SELECT generation FROM build_reference_generations WHERE project_id = ? AND owner_type = ? AND owner_id = ? FOR UPDATE",
    ]);
    expect(sent[2]?.values).toEqual(["p", "baseline", "a"]);
  });
});

describe("a deadlock", () => {
  const deadlock = Object.assign(new Error("deadlock"), { errno: 1213 });

  /** Fail the first `times` statements that match. */
  function failing(match: string, times: number) {
    let left = times;
    return recording((text) => {
      if (text.startsWith(match) && left > 0) {
        left -= 1;
        throw deadlock;
      }
      return [{ retention_state: "deleting", generation: 0 }];
    });
  }

  it("repeats an operation of the lifecycle's own statements", async () => {
    const { sent, pool } = failing("SELECT retention_state", 2);
    expect(await createBuildReferenceLifecycle(pool).claimDeletion("p", "1")).toBe("deleting");
    expect(sent.filter(({ text }) => text === "START TRANSACTION")).toHaveLength(3);
  });

  it("never repeats a caller's domain write", async () => {
    const { pool } = failing("DELETE FROM build_references", 1);
    const write = vi.fn(async () => await Promise.resolve());
    await expect(
      createBuildReferenceLifecycle(pool).replaceFencedReferences(owner, 0, [], write),
    ).rejects.toBe(deadlock);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("is not confused with a stale generation", async () => {
    const { sent, pool } = recording(() => [{ generation: 2 }]);
    await expect(
      createBuildReferenceLifecycle(pool).replaceFencedReferences(
        owner,
        1,
        [],
        async () => await Promise.resolve(),
      ),
    ).rejects.toBeInstanceOf(ReferenceGenerationConflict);
    expect(sent.at(-1)?.text).toBe("ROLLBACK");
  });
});

describe("statements that differ from Postgres", () => {
  it("answers how many rows a delete removed from the driver's count", async () => {
    const { pool } = recording(() => ({ affectedRows: 3 }));
    const dialect = mysqlLifecycle(pool);
    const removed = await dialect.transaction(
      "once",
      async (tx) => await tx.remove(dialect.forUpdate),
    );
    expect(removed).toBe(3);
  });

  it("pins only a build that is not pinned yet", async () => {
    for (const [present, added] of [
      [[{ found: 1 }], false],
      [[], true],
    ] as const) {
      const { sent, pool } = recording(() => present);
      const dialect = mysqlLifecycle(pool);
      // oxlint-disable-next-line no-await-in-loop -- two cases, one after the other
      const result = await dialect.transaction(
        "once",
        async (tx) => await dialect.addReference(tx, owner, "1"),
      );
      expect(result).toBe(added);
      expect(inside(sent)).toHaveLength(added ? 2 : 1);
    }
  });

  it("records releases in slices, so no statement grows with the build", async () => {
    const { sent, pool } = recording();
    const dialect = mysqlLifecycle(pool);
    const hashes = Array.from({ length: 12_000 }, (_, index) => `h${index}`);
    await dialect.transaction("once", async (tx) => {
      await dialect.recordReleases(tx, "1", hashes, "2026-01-01T00:00:00.000Z");
    });
    const values = sent.slice(2, -1).map((statement) => statement.values as string[]);
    expect(values.map((each) => each.length / 3)).toEqual([5000, 5000, 2000]);
    expect(values[0]?.slice(0, 3)).toEqual(["1", "h0", "2026-01-01 00:00:00.000"]);
  });
});
