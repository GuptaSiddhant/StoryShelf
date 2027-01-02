/**
 * Writes each dialect's boot DDL (ADR 0041 decision 3) from core's neutral tables to
 * `packages/db/src/<dialect>/generated-ddl.ts`. `ddl-generator/drift.test.ts` fails until the
 * committed files match the tables.
 *
 *   nub packages/db/scripts/generate-ddl.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DIALECTS, generatedModule, generatedPath } from "../src/ddl-generator/index.ts";

await Promise.all(
  DIALECTS.map(async (dialect) => {
    const text = await generatedModule(dialect);
    writeFileSync(join(import.meta.dirname, "../src", generatedPath(dialect)), text);
    process.stdout.write(`Wrote packages/db/src/${generatedPath(dialect)}\n`);
  }),
);
