/**
 * `user_invite_tokens_user_id_idx` on embedded Postgres (PGlite): a database from an earlier
 * release, which has the table without the index, gains it at boot (ADR 0053 expand step).
 */
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it, vi } from "vitest";
import { runMigrations } from "./migrate.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const INDEX = "user_invite_tokens_user_id_idx";

describe("the invite-token user index on an existing Postgres database", () => {
  it("is created at boot, and a second boot keeps it", async () => {
    const client = new PGlite();
    const run = async (sql: string) => (await client.exec(sql)).flatMap((result) => result.rows);
    const indexes = async () =>
      (
        await client.query<{ indexname: string }>(
          "SELECT indexname FROM pg_indexes WHERE tablename = 'user_invite_tokens'",
        )
      ).rows.map((row) => row.indexname);
    await runMigrations(run);
    await client.exec(`DROP INDEX ${INDEX}`);
    expect(await indexes()).not.toContain(INDEX);

    await runMigrations(run);
    expect(await indexes()).toContain(INDEX);
    await runMigrations(run);
    expect(await indexes()).toContain(INDEX);
  });
});
