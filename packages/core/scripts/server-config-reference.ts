/**
 * Writes the website's configuration reference (ADR 0056) from the server settings registry to
 * `apps/website/src/content/docs/guides/config-reference.md`, then formats it. `reference.test.ts`
 * fails until the committed copy matches the registry.
 *
 *   nub packages/core/scripts/server-config-reference.ts
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  SERVER_CONFIG_REFERENCE_PATH,
  serverConfigReference,
} from "../src/server-settings/reference.ts";

const root = join(import.meta.dirname, "../../..");
const path = join(root, SERVER_CONFIG_REFERENCE_PATH);
writeFileSync(path, serverConfigReference());
execFileSync("nubx", ["oxfmt", path], { cwd: root, stdio: "inherit" });
process.stdout.write(`Wrote ${SERVER_CONFIG_REFERENCE_PATH}\n`);
