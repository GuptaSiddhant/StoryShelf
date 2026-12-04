/**
 * Writes the config file's JSON Schema (ADR 0056) from the server settings registry to
 * `config/storyshelf.server.schema.json`, then formats it. `json-schema.test.ts` fails until the
 * committed copy matches the registry.
 *
 *   nub packages/core/scripts/server-config-schema.ts
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  SERVER_CONFIG_SCHEMA_PATH,
  serverConfigJsonSchema,
} from "../src/server-settings/json-schema.ts";

const root = join(import.meta.dirname, "../../..");
const path = join(root, SERVER_CONFIG_SCHEMA_PATH);
writeFileSync(path, `${JSON.stringify(serverConfigJsonSchema(), null, 2)}\n`);
execFileSync("nubx", ["oxfmt", path], { cwd: root, stdio: "inherit" });
process.stdout.write(`Wrote ${SERVER_CONFIG_SCHEMA_PATH}\n`);
