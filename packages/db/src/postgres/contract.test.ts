import { PGlite } from "@electric-sql/pglite";
import {
  buildLifecycleContractSuite,
  databaseContractSuite,
  jobHoldContractSuite,
  jobLifecycleContractSuite,
  pushSubscriptionContractSuite,
  runLifecycleContractSuite,
} from "@storyshelf/core/test-helpers";
import { afterEach } from "vitest";
import { createPostgresDatabase } from "./index.ts";
import { createPgliteDatabase } from "./pglite.ts";

// Starting an empty PGlite runs Postgres's `initdb` in WASM: over a second of wall time and two of
// CPU before a case does anything, which under a loaded `turbo verify` overran the test timeout
// (#1378). Run it once and start every case from a copy of that empty data directory (a fifth of the
// cost). Migrations still run from scratch in each case. Top-level, so no hook timeout applies.
const seed = new PGlite("memory://");
// Not optional: `dumpDataDir` on an instance that is still starting never resolves.
await seed.waitReady;
const emptyDataDir = await seed.dumpDataDir("none");
await seed.close();

/** Injected clients are the caller's to close, and an unclosed one holds its WASM heap. */
const clients: PGlite[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map(async (client) => await client.close()));
});

function emptyPglite(): ReturnType<typeof createPgliteDatabase> {
  const client = new PGlite({ loadDataDir: emptyDataDir });
  clients.push(client);
  return createPgliteDatabase({ client });
}

databaseContractSuite("pglite", emptyPglite);
buildLifecycleContractSuite("pglite", emptyPglite);
// This suite keeps one database for all its cases, so `afterEach` must not close it.
jobHoldContractSuite("pglite", () => createPgliteDatabase());
jobLifecycleContractSuite("pglite", emptyPglite);
runLifecycleContractSuite("pglite", emptyPglite);
pushSubscriptionContractSuite("pglite", emptyPglite);

// Real Postgres, on the same disposable database the live lifecycle suite uses (see
// build-reference-lifecycle.test.ts): the pair test only creates its own projects and builds.
const LIVE =
  process.env["LIVE_CLOUD"] === "1" &&
  process.env["POSTGRES_SCHEMA_MUTATION_TEST"] === "1" &&
  process.env["DATABASE_URL"] !== undefined;
if (LIVE) {
  buildLifecycleContractSuite("postgres", () =>
    createPostgresDatabase({ url: process.env["DATABASE_URL"] ?? "" }),
  );
  jobHoldContractSuite("postgres", () =>
    createPostgresDatabase({ url: process.env["DATABASE_URL"] ?? "" }),
  );
  jobLifecycleContractSuite("postgres", () =>
    createPostgresDatabase({ url: process.env["DATABASE_URL"] ?? "" }),
  );
  runLifecycleContractSuite("postgres", () =>
    createPostgresDatabase({ url: process.env["DATABASE_URL"] ?? "" }),
  );
}
