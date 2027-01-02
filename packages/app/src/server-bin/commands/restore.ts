import { normalizeRelease } from "@storyshelf/core/adapter/database";
import { checkStorage } from "@storyshelf/core/retention";
import { resolve } from "node:path";
import { packageVersion } from "../../package-version.ts";
import { locateData, type DataLocation } from "../backup/data-location.ts";
import { DAMAGED_HINT } from "../backup/database-lock.ts";
import { restoreBackup, type RestoreResult } from "../backup/restore-backup.ts";
import { interruptible } from "../interruptible.ts";
import type { Io } from "../io.ts";
import { printStorageReport, problemsIn } from "./check-storage.ts";
import { withInstance, type CommandContext } from "./context.ts";

/** What SQLite says of a file it cannot read. */
const DAMAGED = /not a database|malformed|disk I\/O error/iu;

/** Add what to do to an error that says the current database is damaged. */
function explain(error: unknown): unknown {
  const { message } = error as Error;
  return DAMAGED.test(message) ? new Error(`${message}. ${DAMAGED_HINT}`, { cause: error }) : error;
}

/** Where the instance keeps its data. Its own connection is closed again before anything is moved. */
async function locate(ctx: CommandContext): Promise<DataLocation> {
  try {
    return await withInstance(ctx, "tool", async ({ options }) => await locateData(options));
  } catch (error) {
    throw explain(error);
  }
}

function report({ manifest, schemaRelease, replaced }: RestoreResult, io: Io): void {
  io.out(
    `Restored the backup of ${manifest.createdAt} (release ${manifest.storyshelfVersion}): the database and ${manifest.storage.files} stored file(s)`,
  );
  for (const dir of replaced) {
    io.out(`The old data is in ${dir}. Delete it once you have checked the restored instance.`);
  }
  if (needsMigration(schemaRelease)) {
    io.out(
      `The database is as release ${schemaRelease ?? "unknown"} left it: restore does not migrate. storyshelf-server migrate does, and so does serve when it starts.`,
    );
  }
  io.out("Start the server with the SHELF_SECRET of the backup: stored credentials need it.");
}

/** Whether the restored database has another schema level than this release writes. */
function needsMigration(schemaRelease: string | null): boolean {
  return normalizeRelease(schemaRelease) !== normalizeRelease(packageVersion());
}

/**
 * Run the `check-storage` check on the restored data. An older database may lack columns this release
 * reads until something migrates it: that is said, and is not a failure.
 */
async function verify(ctx: CommandContext, schemaRelease: string | null): Promise<number> {
  try {
    const found = await withInstance(
      ctx,
      "tool",
      async ({ options: { database: db, storage } }) => await checkStorage({ db, storage }),
    );
    printStorageReport(found, ctx.io);
    return problemsIn(found) > 0 ? 1 : 0;
  } catch (error) {
    const older = needsMigration(schemaRelease);
    ctx.io.err(
      older
        ? "The storage check needs a migrated database. Migrate it, then run storyshelf-server check-storage."
        : `The data is restored, but the storage check failed: ${(error as Error).message}`,
    );
    return older ? 0 : 1;
  }
}

/**
 * `restore`: put a `backup` archive back. Refuses while another process has the database open, and
 * refuses to replace data without `--force`, which moves the old data aside. Exits 1 when the restored
 * database names files that the archive did not hold.
 */
export async function restore(ctx: CommandContext): Promise<number> {
  const { from, force = false } = ctx.flags;
  if (from === undefined) throw new Error("--from <file> is required");
  const location = await locate(ctx);
  const result = await interruptible(async (signal) => {
    try {
      const release = packageVersion();
      return await restoreBackup({ from: resolve(from), location, force, release, signal });
    } catch (error) {
      throw explain(error);
    }
  });
  report(result, ctx.io);
  return await verify(ctx, result.schemaRelease);
}
