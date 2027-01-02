/**
 * The CI drift check (ADR 0041 task 4). Run it through turbo (`nub run test`, as CI does): vitest alone
 * reads core's last build, so a table changed since then goes unnoticed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DIALECTS, generatedModule, generatedPath, REGENERATE } from "./index.ts";

it.each(DIALECTS)("the checked-in %s DDL matches core's neutral tables", async (dialect) => {
  const checkedIn = readFileSync(join(import.meta.dirname, "..", generatedPath(dialect)), "utf8");
  expect(
    checkedIn,
    `packages/db/src/${generatedPath(dialect)} is out of date. Run \`${REGENERATE}\` from the repository root and commit the result.`,
  ).toBe(await generatedModule(dialect));
});
