import { readSetting } from "@storyshelf/core/config";
// Entry of `migrate-to-s3.sh`: copies the volume's storage tree to the bucket named by the app's
// own S3 environment (`SHELF_S3_BUCKET`, `AWS_*`), through the same adapters the server uses.
import { createLocalStorage } from "@storyshelf/core/storage/local";
import { migrateStorage } from "./migrate.ts";
import { storageFromEnv } from "./storage.ts";

const env = process.env;
const dryRun = process.argv.includes("--dry-run");
const dataDir = readSetting(env, "SHELF_DATA_DIR") ?? "/data";
const target = storageFromEnv(env, dataDir);
if (target.log.storage !== "s3") {
  throw new Error("SHELF_S3_BUCKET is not set: nothing to migrate to.");
}
const result = await migrateStorage(createLocalStorage(dataDir), target.storage, { dryRun });
// Counts and the endpoint origin; never the bucket or a credential. Only the keys that failed are
// named (storage paths: ids and content hashes), so the operator knows what to check before cleaning up.
process.stdout.write(
  `${JSON.stringify({
    dryRun,
    copied: result.copied.length,
    skipped: result.skipped.length,
    ignored: result.ignored.length,
    failed: result.failed.length,
    endpointOrigin: target.log.endpointOrigin,
  })}\n`,
);
for (const failure of result.failed) {
  process.stdout.write(`${JSON.stringify({ failed: failure.key, reason: failure.reason })}\n`);
}
if (result.failed.length > 0) process.exitCode = 1;
