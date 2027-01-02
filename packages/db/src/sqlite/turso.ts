import type { Client } from "@libsql/client";
import type { createClient } from "@libsql/client";
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { gatedMigration, sqlSchemaLevelStore } from "@storyshelf/core/adapter/database";
import type { Logger } from "@storyshelf/core/logger";
import * as drizzleLibsqlCore from "drizzle-orm/libsql/driver-core";
/**
 * Turso/libSQL preset for the SQLite database adapter.
 *
 * Same schema, DDL, and Drizzle factory as the `node:sqlite` default;
 * only the transport differs (`@libsql/client`: `file:`, `libsql://`,
 * `wss://`, or embedded replica via `syncUrl`). Requires the optional
 * `@libsql/client` peer (`nub add @libsql/client`).
 */
import { createRequire } from "node:module";
import { DDL, IDENTITY_STATEMENTS, tableColumns } from "./boot-ddl.ts";
import { CAPTURE_JOB_BACKFILL } from "./capture-job-backfill.ts";
import { commentsRebuildStatements } from "./comments-rebuild.ts";
import { createDrizzleAdapter } from "./drizzle-factory.ts";
import { gitLinksRebuildStatements, hasGitConnectionKey } from "./git-links-rebuild.ts";
import {
  execUnlessAsync,
  isDuplicateColumn,
  isMissingColumn,
  reportSkippedIndexAsync,
  toleratedFor,
} from "./migration-errors.ts";
import { assertReviewSchema } from "./review-schema-check.ts";
import { schema } from "./schema/index.ts";
import { parseTableInfo } from "./table-info.ts";

declare const __PKG_VERSION__: string | undefined;

type LibsqlClient = Client;
type CreateClient = typeof createClient;
type Construct = (client: LibsqlClient) => unknown;

// `driver-core` exports `construct` at runtime but omits it from its typings.
const construct = (drizzleLibsqlCore as unknown as { construct: Construct }).construct;

/**
 * Options for creating a Turso-backed DatabaseAdapter.
 *
 * When `client` is supplied, all other connection options are ignored and
 * the caller owns the lifecycle of the client (teardown is a no-op). This
 * is the hook for embedded replicas with custom sync loops and hermetic
 * tests.
 */
export interface TursoDatabaseOptions {
  url?: string;
  authToken?: string;
  syncUrl?: string;
  syncInterval?: number;
  client?: LibsqlClient;
}

/**
 * Create a Turso/libSQL-backed DatabaseAdapter using Drizzle ORM.
 *
 * @param options - Either a connection `url` (plus `authToken`/`syncUrl`/
 * `syncInterval`) or a preconfigured libSQL `client`.
 * @returns A DatabaseAdapter backed by the Turso database.
 */
export function createTursoDatabase(options: TursoDatabaseOptions): DatabaseAdapter {
  const { client, owned } = resolveClient(options);
  const db = construct(client);

  return createDrizzleAdapter(db, {
    metadata: {
      name: "Turso",
      version: typeof __PKG_VERSION__ === "string" ? __PKG_VERSION__ : "0.0.0",
      description: "Turso/libSQL database adapter",
      kind: "turso",
      category: "database",
    },
    tables: schema,
    migrate: async ({ logger, release }) => {
      await gatedMigration({
        release,
        logger,
        store: sqlSchemaLevelStore(async (sql) => (await client.execute(sql)).rows, "sqlite"),
        migrate: async () => {
          await assertReviewSchema(async (table) =>
            parseTableInfo((await client.execute(`PRAGMA table_info(${table})`)).rows),
          );
          await runMigrations(client, logger);
        },
      });
    },
    close: () => {
      if (owned) {
        client.close();
      }
    },
    ping: async () => {
      await client.execute("SELECT 1");
    },
  });
}

const SUPPORTED_URL = /^(?<proto>libsql|https?|wss?):\/\/|^file:|^:memory:/u;

function isSupportedUrl(url: string): boolean {
  return SUPPORTED_URL.test(url);
}

/** Resolve the libSQL client, distinguishing caller-owned from owned. */
function resolveClient(options: TursoDatabaseOptions): { client: LibsqlClient; owned: boolean } {
  if (options.client) {
    return { client: options.client, owned: false };
  }
  const url = options.url?.trim();
  if (!url) {
    throw new Error(
      "createTursoDatabase: provide `url` (or `syncUrl` with a `file:` url) or a preconfigured `client`",
    );
  }
  if (!isSupportedUrl(url)) {
    throw new Error(
      `createTursoDatabase: unsupported url "${url}" (expected libsql://, https://, wss://, file:, or :memory:)`,
    );
  }
  return {
    client: createNodeClient({
      url,
      authToken: options.authToken,
      syncUrl: options.syncUrl,
      syncInterval: options.syncInterval,
    }),
    owned: true,
  };
}

/**
 * Load the default Node client only when a URL is used. Importing
 * `@libsql/client` at module load pulls in its native addon, which makes a
 * process that only injects a `sqlite3` client (tests, embedded replicas)
 * crash on teardown under some Node versions.
 */
let nodeCreateClient: CreateClient | undefined;

function createNodeClient(config: Parameters<CreateClient>[0]): Client {
  nodeCreateClient ??= (
    createRequire(import.meta.url)("@libsql/client") as { createClient: CreateClient }
  ).createClient;
  return nodeCreateClient(config);
}

const WEBHOOK_SECRET_DROP = "ALTER TABLE webhooks DROP COLUMN secret";

async function runMigrations(client: LibsqlClient, logger: Logger | undefined): Promise<void> {
  await client.executeMultiple(DDL);
  await ensureColumns(client, DDL);
  for (const statement of IDENTITY_STATEMENTS) {
    // oxlint-disable-next-line no-await-in-loop -- ordered: drop old indexes, then create new
    const skipped = await execUnlessAsync(
      async (sql) => await client.execute(sql),
      statement,
      toleratedFor(statement),
    );
    if (skipped) {
      // oxlint-disable-next-line no-await-in-loop -- one report per skipped index, in order
      await reportSkippedIndexAsync(
        statement,
        async (sql) => {
          const rows = (await client.execute(sql)).rows as unknown as {
            duplicate_groups?: unknown;
          }[];
          return Number(rows[0]?.duplicate_groups ?? 0);
        },
        logger,
      );
    }
  }
  await client.execute(CAPTURE_JOB_BACKFILL); // not ignored: see its doc
  await execUnlessAsync(
    async (sql) => await client.execute(sql),
    WEBHOOK_SECRET_DROP,
    isMissingColumn,
  );
  await migrateTables(client);
}

/** Add any DDL column missing from a volume created before it shipped. */
async function ensureColumns(client: LibsqlClient, ddl: string): Promise<void> {
  const inspected = await Promise.all(
    [...tableColumns(ddl)].map(async ([table, columns]) => {
      const result = await client.execute(`PRAGMA table_info(${table})`);
      const rows = result.rows as unknown as { name: unknown }[];
      const existing = new Set(rows.map((row) => String(row.name)));
      return { table, columns, existing };
    }),
  );
  const statements = inspected.flatMap(({ table, columns, existing }) =>
    columns
      .filter((column) => isMissing(column, existing))
      .map((column) => [table, column] as const),
  );
  await Promise.all(
    statements.map(async ([table, column]) => {
      await execUnlessAsync(
        async (sql) => await client.execute(sql),
        `ALTER TABLE ${table} ADD COLUMN ${column}`,
        isDuplicateColumn,
      );
    }),
  );
}

function isMissing(column: string, existing: Set<string>): boolean {
  const [name] = column.split(/\s+/u);
  return name !== undefined && !existing.has(name);
}

async function migrateTables(client: LibsqlClient): Promise<void> {
  await migrateCommentsTable(client);
  await migrateGitLinksTable(client);
}

/** Rebuild `git_repository_links` without its foreign key to `git_connections` (#1543); a write `batch` is one transaction. */
async function migrateGitLinksTable(client: LibsqlClient): Promise<void> {
  const result = await client.execute(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name='git_repository_links'",
  );
  const sql = (result.rows[0] as unknown as { sql: string } | undefined)?.sql;
  if (!hasGitConnectionKey(sql)) {
    return;
  }
  await client.batch(gitLinksRebuildStatements(), "write");
}

async function migrateCommentsTable(client: LibsqlClient): Promise<void> {
  const result = await client.execute(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name='comments'",
  );
  const sql = (result.rows[0] as unknown as { sql: string } | undefined)?.sql;
  if (!sql?.includes("user_id TEXT NOT NULL REFERENCES users")) {
    return;
  }
  await recreateCommentsTable(client);
}

/**
 * Swap `comments` for a table whose `user_id` may be null. A write `batch` is one transaction, so a
 * failure leaves the old table as it was. Nothing references `comments`, so foreign keys need not
 * be switched off for the swap.
 */
async function recreateCommentsTable(client: LibsqlClient): Promise<void> {
  await client.batch(commentsRebuildStatements(), "write");
}
