/**
 * `user_invite_tokens_user_id_idx` on MySQL, against a fake server: a database from an earlier
 * release gains it at boot (ADR 0053 expand step), and the duplicate-key error of the next boot is
 * tolerated. The round trip on a real server is the gated live suites.
 */
import { describe, expect, it } from "vitest";
import { runMigrations } from "./migrate.ts";

const INDEX = "user_invite_tokens_user_id_idx";

describe("the invite-token user index on an existing MySQL database", () => {
  it("is created at boot, and a second boot tolerates it", async () => {
    const indexes = new Set<string>();
    let duplicates = 0;
    const run = async (sql: string): Promise<unknown[]> => {
      await Promise.resolve();
      const created = /^CREATE (?:UNIQUE )?INDEX (?<name>\w+) ON/u.exec(sql)?.groups?.["name"];
      if (created !== undefined && indexes.has(created)) {
        duplicates += created === INDEX ? 1 : 0;
        throw Object.assign(new Error("Duplicate key name"), { code: "ER_DUP_KEYNAME" });
      }
      if (created !== undefined) indexes.add(created);
      const named = /index_name = '(?<name>\w+)'/u.exec(sql)?.groups?.["name"];
      return named !== undefined && indexes.has(named) ? [{ 1: 1 }] : [];
    };
    await runMigrations(run);
    expect(indexes).toContain(INDEX);
    await runMigrations(run);
    expect(duplicates).toBe(1);
  });
});
