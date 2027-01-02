/**
 * Generates each dialect's boot DDL from core's neutral tables (ADR 0041 decision 3): the dialect's
 * table factory builds them, `drizzle-kit` writes the SQL, and `render.ts` makes it safe to run on
 * every boot. Development only: nothing an adapter imports reaches this folder, so neither it nor
 * `drizzle-kit` is published. `nub packages/db/scripts/generate-ddl.ts` writes the files.
 */
import * as ns from "@storyshelf/core/db";
import * as mysqlKit from "drizzle-kit/payload/mysql";
import * as postgresKit from "drizzle-kit/payload/postgres";
import * as sqliteKit from "drizzle-kit/payload/sqlite";
import { mysqlTableOf } from "../mysql/table-factory.ts";
import { pgTableOf } from "../postgres/table-factory.ts";
import { sqliteTableOf } from "../sqlite/table-factory.ts";
import { AFTER_COLUMNS, NOT_CREATED } from "./left-out.ts";
import { parseKitStatements } from "./parse.ts";
import { renderBootDdl, type Dialect } from "./render.ts";

export const DIALECTS: readonly Dialect[] = ["sqlite", "postgres", "mysql"];

/** The command a failing drift check names. Run it from the repository root. */
export const REGENERATE = "nub packages/db/scripts/generate-ddl.ts";

/** The auth engine's tables keep their hand-written DDL (`auth-ddl.ts`, ADR 0041 decision 3). */
const AUTH_TABLES: ReadonlySet<ns.NeutralTable> = new Set<ns.NeutralTable>([
  ns.authUser,
  ns.authSession,
  ns.authAccount,
  ns.authVerification,
  ns.authPasskey,
  ns.authSsoProvider,
]);
const TABLES = ns.NEUTRAL_TABLES.filter((table) => !AUTH_TABLES.has(table));

/** `drizzle-kit`'s own statements for an empty database. */
const KIT_STATEMENTS: Record<Dialect, () => Promise<string[]>> = {
  sqlite: async () =>
    await sqliteKit.generateMigration(
      await sqliteKit.generateDrizzleJson({}),
      await sqliteKit.generateDrizzleJson(ns.buildAll(TABLES, sqliteTableOf, {})),
    ),
  postgres: async () =>
    await postgresKit.generateMigration(
      await postgresKit.generateDrizzleJson({}),
      await postgresKit.generateDrizzleJson(ns.buildAll(TABLES, pgTableOf, {})),
    ),
  mysql: async () =>
    await mysqlKit.generateMigration(
      await mysqlKit.generateDrizzleJson({}),
      await mysqlKit.generateDrizzleJson(ns.buildAll(TABLES, mysqlTableOf, {})),
    ),
};

/** The path of a dialect's generated file, from the package's `src`. */
export const generatedPath = (dialect: Dialect): string => `${dialect}/generated-ddl.ts`;

/** The whole text of a dialect's `generated-ddl.ts`. */
export async function generatedModule(dialect: Dialect): Promise<string> {
  const tables = parseKitStatements(await KIT_STATEMENTS[dialect]());
  const ddl = renderBootDdl(tables, dialect, [...AFTER_COLUMNS[dialect], ...NOT_CREATED[dialect]]);
  const body = ddl.replaceAll(/[\\`]|\$\{/gu, String.raw`\$&`);
  return `/**
 * Generated from core's neutral tables (\`packages/core/src/db/tables/\`). Do not edit: change the
 * table, then run \`${REGENERATE}\`.
 */
export const GENERATED_DDL = \`
${body}
\`;
`;
}
