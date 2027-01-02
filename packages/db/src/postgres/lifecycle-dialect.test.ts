/** Postgres' locks as they reach the driver; that they hold is the real-server suites' proof. */
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { postgresLifecycle } from "./lifecycle-dialect.ts";

const owner = { projectId: "p", type: "baseline", id: "a" } as const;
const renderer = new PgDialect();

/** The dialect over a database that records each statement and answers `rows`. */
function recording(rows: Record<string, unknown>[]) {
  const sent: string[] = [];
  const configs: unknown[] = [];
  const execute = async (statement: SQL) => {
    sent.push(renderer.sqlToQuery(statement).sql.replaceAll(/\s+/gu, " "));
    return await Promise.resolve(rows);
  };
  const dialect = postgresLifecycle({
    transaction: async <R>(fn: (tx: unknown) => Promise<R>, config: unknown) => {
      configs.push(config);
      return await fn({ execute });
    },
  });
  return { dialect, sent, configs };
}

describe("postgresLifecycle", () => {
  it("opens every transaction at READ COMMITTED", async () => {
    const { dialect, configs } = recording([]);
    await dialect.transaction("once", async () => await Promise.resolve());
    await dialect.transaction("repeatable", async () => await Promise.resolve());
    const level = { isolationLevel: "read committed" };
    expect(configs).toEqual([level, level]);
  });

  it("creates the fence row if it is missing, then locks it FOR UPDATE", async () => {
    const { dialect, sent } = recording([{ generation: "4" }]);
    const generation = await dialect.transaction(
      "once",
      async (tx) => await dialect.lockFence(tx, owner),
    );
    expect(generation).toBe(4);
    expect(sent).toEqual([
      "INSERT INTO build_reference_generations (project_id, owner_type, owner_id, generation) VALUES ($1, $2, $3, 0) ON CONFLICT DO NOTHING",
      "SELECT generation FROM build_reference_generations WHERE project_id = $1 AND owner_type = $2 AND owner_id = $3 FOR UPDATE",
    ]);
  });

  it("counts the rows a delete returns", async () => {
    const { dialect, sent } = recording([{ removed: 1 }, { removed: 1 }]);
    const removed = await dialect.transaction(
      "once",
      async (tx) => await tx.remove(dialect.forUpdate),
    );
    expect(removed).toBe(2);
    expect(sent).toEqual(["FOR UPDATE RETURNING 1 AS removed"]);
  });

  it("says whether a pin was new", async () => {
    for (const [rows, added] of [
      [[{ added: 1 }], true],
      [[], false],
    ] as const) {
      const { dialect } = recording([...rows]);
      // oxlint-disable-next-line no-await-in-loop -- two cases, one after the other
      const result = await dialect.transaction(
        "once",
        async (tx) => await dialect.addReference(tx, owner, "1"),
      );
      expect(result).toBe(added);
    }
  });
});
