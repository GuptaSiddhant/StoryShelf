// Entry of `migrate-to-s3.sh`: copies the volume's storage tree to the bucket the server uses (the
// config file's `storage.bucket`, else Fly's `BUCKET_NAME`; `AWS_*` from the environment), through
// the same adapters and the same config file (`/app/config/storyshelf.server.jsonc`) as the server.
import { loadServerConfig } from "@storyshelf/core/config";
import { createLocalStorage } from "@storyshelf/core/storage/local";
import { dataDirOf, demoFile } from "./file-settings.ts";
import { migrateStorage, migrationReport } from "./migrate.ts";
import { storageFrom } from "./storage.ts";

const env = process.env;
const dryRun = process.argv.includes("--dry-run");
const file = demoFile((await loadServerConfig(env, { projectDir: process.cwd() })).file);
const dataDir = dataDirOf(file);
const target = storageFrom(file, env, dataDir);
if (target.log.storage !== "s3") {
  throw new Error(
    "No bucket is configured (storage.bucket or BUCKET_NAME): nothing to migrate to.",
  );
}
const result = await migrateStorage(createLocalStorage(dataDir), target.storage, { dryRun });
const report = migrationReport(result, dryRun, target.log.endpointOrigin);
for (const line of report.lines) process.stdout.write(`${line}\n`);
process.exitCode = report.exitCode;
