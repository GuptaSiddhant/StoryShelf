import { stat, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import type { DataLocation } from "./data-location.ts";
import type { BackupManifest } from "./manifest.ts";

/**
 * Throw when the disk has no room for what the manifest announces. The unpacking stops at the
 * announced sizes, so this also keeps a false manifest from filling the disk of a running host.
 */
export async function refuseFullDisk(
  location: DataLocation,
  { database, storage }: Pick<BackupManifest, "database" | "storage">,
): Promise<void> {
  const databaseDir = dirname(location.database);
  const shared = (await stat(databaseDir)).dev === (await stat(location.storage)).dev;
  const needs: [string, number][] = shared
    ? [[location.storage, database.bytes + storage.bytes]]
    : [
        [location.storage, storage.bytes],
        [databaseDir, database.bytes],
      ];
  for (const [dir, bytes] of needs) {
    // oxlint-disable-next-line no-await-in-loop -- two at most
    const { bavail, bsize } = await statfs(dir);
    if (bytes > bavail * bsize) {
      throw new Error(
        `Not enough free space in ${dir}: the backup needs ${bytes} bytes beside the current data, and ${bavail * bsize} are free`,
      );
    }
  }
}
