/**
 * The shared build-reference contract (ADR 0039) against Postgres.
 *
 * PGlite always runs. It is one in-process connection, so it proves the SQL (the statements, the
 * constraints, rollback of domain writes) but NOT cross-connection locking: its "first" and "second"
 * lifecycles queue behind each other's transactions. Real Postgres proves the locks. It runs when
 * `LIVE_CLOUD=1`, `POSTGRES_SCHEMA_MUTATION_TEST=1` (this database may be wiped: the suite clears
 * `content_uses` and its collector pass claims every idle hash) and `DATABASE_URL` are set, which the
 * CI job `postgres-lifecycle` and the nightly compatibility workflow do against a disposable service
 * container, each lifecycle on its own connection.
 */
import { PGlite } from "@electric-sql/pglite";
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { createShelfLogger } from "@storyshelf/core/logger";
import {
  buildReferenceContractSuite,
  previousBaselineContractSuite,
} from "@storyshelf/core/test-helpers";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  claimSeesTheAdmissionItWaitedFor,
  takesEachStepOnce,
} from "../lifecycle/test-fixtures/races.ts";
import { createBuildReferenceLifecycle } from "./build-reference-lifecycle.ts";
import { createPostgresDatabase } from "./index.ts";
import { createPgliteDatabase } from "./pglite.ts";
import {
  seed,
  marker,
  recordsManyHashes,
  claimsManyIdleHashes,
  advancesPastInt32,
  LOCK_WAITS,
  STRICTER_DEFAULT,
  untilLockWait,
} from "./test-fixtures/retention-support.ts";

const silent = createShelfLogger({ level: "silent" });
// The live half deletes every `content_uses` row and claims idle ones: only a disposable database may run it.
const LIVE =
  process.env["LIVE_CLOUD"] === "1" &&
  process.env["POSTGRES_SCHEMA_MUTATION_TEST"] === "1" &&
  process.env["DATABASE_URL"] !== undefined;
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let pglite: Promise<{ client: PGlite; adapter: DatabaseAdapter }> | undefined;

async function sharedPglite(): Promise<{ client: PGlite; adapter: DatabaseAdapter }> {
  pglite ??= (async () => {
    const client = new PGlite();
    const adapter = createPgliteDatabase({ client });
    await adapter.lifecycle?.setup({ config: {}, logger: silent });
    return { client, adapter };
  })();
  return await pglite;
}

afterAll(async () => {
  await (await pglite)?.client.close();
});

buildReferenceContractSuite("Postgres (PGlite, one connection)", async (run) => {
  const { client, adapter } = await sharedPglite();
  const lifecycle = createBuildReferenceLifecycle(drizzlePglite({ client }));
  const seeded = await seed(adapter);
  await run({
    first: lifecycle,
    second: createBuildReferenceLifecycle(drizzlePglite({ client })),
    owner: seeded.owner,
    buildIds: seeded.buildIds,
    marker: marker(seeded.run, async (name) => {
      const result = await client.query<{ n: string }>(
        "SELECT COUNT(*)::text AS n FROM projects WHERE name = $1",
        [name],
      );
      return Number(result.rows[0]?.n);
    }),
  });
});

previousBaselineContractSuite("Postgres (PGlite, one connection)", async (use) => {
  const { client, adapter } = await sharedPglite();
  const buildReferenceLifecycle = createBuildReferenceLifecycle(drizzlePglite({ client }));
  await use({
    first: { ...adapter, buildReferenceLifecycle },
    second: { ...adapter, buildReferenceLifecycle },
  });
});

it("fences a generation above 2^31 (PGlite)", async () => {
  const { client, adapter } = await sharedPglite();
  await advancesPastInt32(adapter, createBuildReferenceLifecycle(drizzlePglite({ client })));
});

it("claims tens of thousands of idle hashes in one pass (PGlite)", async () => {
  const { client, adapter } = await sharedPglite();
  await claimsManyIdleHashes(adapter, createBuildReferenceLifecycle(drizzlePglite({ client })));
});

it("records tens of thousands of hashes in one call (PGlite)", async () => {
  const { client, adapter } = await sharedPglite();
  await recordsManyHashes(adapter, createBuildReferenceLifecycle(drizzlePglite({ client })));
});

describe.skipIf(!LIVE)("real Postgres, one connection per lifecycle", () => {
  const url = process.env["DATABASE_URL"] ?? "";
  const clients = [postgres(url), postgres(url), postgres(url)] as const;
  afterAll(async () => {
    await Promise.all(clients.map(async (client) => await client.end()));
  });

  previousBaselineContractSuite("Postgres (real server)", async (use) => {
    const [first, second] = [createPostgresDatabase({ url }), createPostgresDatabase({ url })];
    try {
      await first.lifecycle?.setup({ config: {}, logger: silent });
      await second.lifecycle?.setup({ config: {}, logger: silent });
      await use({ first, second });
    } finally {
      await first.lifecycle?.teardown();
      await second.lifecycle?.teardown();
    }
  });

  buildReferenceContractSuite("Postgres (real server)", async (run) => {
    const [one, two, reader] = clients;
    const adapter = createPostgresDatabase({ client: one });
    await adapter.lifecycle?.setup({ config: {}, logger: silent });
    const seeded = await seed(adapter);
    await run({
      first: createBuildReferenceLifecycle(drizzlePostgres({ client: one })),
      second: createBuildReferenceLifecycle(drizzlePostgres({ client: two })),
      owner: seeded.owner,
      buildIds: seeded.buildIds,
      marker: marker(seeded.run, async (name) => {
        const rows = await reader`SELECT COUNT(*)::int AS n FROM projects WHERE name = ${name}`;
        return Number(rows[0]?.["n"]);
      }),
    });
  });

  it("fences a generation above 2^31 (real server)", async () => {
    const [one] = clients;
    const adapter = createPostgresDatabase({ client: one });
    await adapter.lifecycle?.setup({ config: {}, logger: silent });
    const lifecycle = createBuildReferenceLifecycle(drizzlePostgres({ client: one }));
    await advancesPastInt32(adapter, lifecycle);
  });

  it("gives each deletion step to one of two cleaners that ask at the same moment", async () => {
    const [one, two] = clients;
    const adapter = createPostgresDatabase({ client: one });
    await adapter.lifecycle?.setup({ config: {}, logger: silent });
    await takesEachStepOnce(
      async () => await seed(adapter),
      [
        createBuildReferenceLifecycle(drizzlePostgres({ client: one })),
        createBuildReferenceLifecycle(drizzlePostgres({ client: two })),
      ],
    );
  });

  it("protects a just-pinned build on a server whose default isolation is stricter", async () => {
    const [one, , reader] = clients;
    const adapter = createPostgresDatabase({ client: one });
    await adapter.lifecycle?.setup({ config: {}, logger: silent });
    const strict = [0, 1].map(() =>
      postgres(url, { connection: { default_transaction_isolation: STRICTER_DEFAULT } }),
    );
    const [writer, claimer] = strict as [(typeof strict)[0], (typeof strict)[0]];
    try {
      const [level] = await claimer`SHOW transaction_isolation`;
      expect(level?.["transaction_isolation"]).toBe(STRICTER_DEFAULT);
      await claimSeesTheAdmissionItWaitedFor(
        async () => await seed(adapter),
        [
          createBuildReferenceLifecycle(drizzlePostgres({ client: writer })),
          createBuildReferenceLifecycle(drizzlePostgres({ client: claimer })),
        ],
        async () => {
          await untilLockWait(async () => Number((await reader.unsafe(LOCK_WAITS))[0]?.["n"]));
        },
      );
    } finally {
      await Promise.all(strict.map(async (client) => await client.end()));
    }
  });

  it("widens an INTEGER generation while two instances boot at once", async () => {
    const [one, two, reader] = clients;
    await reader`DELETE FROM build_reference_generations WHERE generation > 2147483647`;
    await reader`ALTER TABLE build_reference_generations ALTER COLUMN generation TYPE INTEGER`;
    await Promise.all(
      [one, two].map(async (client) => {
        await createPostgresDatabase({ client }).lifecycle?.setup({ config: {}, logger: silent });
      }),
    );
    const columns = await reader`SELECT data_type FROM information_schema.columns
      WHERE table_name = 'build_reference_generations' AND column_name = 'generation'`;
    expect(columns[0]?.["data_type"]).toBe("bigint");
  });

  it("records tens of thousands of hashes in one call (real server)", async () => {
    const [one] = clients;
    const adapter = createPostgresDatabase({ client: one });
    await adapter.lifecycle?.setup({ config: {}, logger: silent });
    await recordsManyHashes(
      adapter,
      createBuildReferenceLifecycle(drizzlePostgres({ client: one })),
    );
  });

  it("claims tens of thousands of idle hashes in one pass (real server)", async () => {
    const [one] = clients;
    const adapter = createPostgresDatabase({ client: one });
    await adapter.lifecycle?.setup({ config: {}, logger: silent });
    await claimsManyIdleHashes(
      adapter,
      createBuildReferenceLifecycle(drizzlePostgres({ client: one })),
    );
  });
});
