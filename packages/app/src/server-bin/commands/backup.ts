import { onShutdownSignals } from "../../node/signals.ts";
import { packageVersion } from "../../package-version.ts";
import { createBackup, type BackupResult } from "../backup/create-backup.ts";
import { locateData } from "../backup/data-location.ts";
import { resolveDestination } from "../backup/destination.ts";
import { rotateArchives } from "../backup/rotation.ts";
import type { Io } from "../io.ts";
import { withInstance, type CommandContext } from "./context.ts";

/** `bytes` in the largest unit that keeps it above 1. */
export function humanBytes(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  return `${(bytes / 1024 ** power).toFixed(power === 0 ? 0 : 1)} ${units[power]}`;
}

/** Say what the archive holds, and what it does not. */
function report(result: BackupResult, io: Io): void {
  const { database, storage, vanished, leftOut } = result;
  io.out(`Backup written: ${result.path}`);
  io.out(
    `Database ${humanBytes(database.bytes)}, ${storage.files} stored file(s) ${humanBytes(storage.bytes)}`,
  );
  io.out(
    "It holds password hashes, sessions and encrypted credentials: keep it private. SHELF_SECRET is not in it.",
  );
  if (vanished > 0) {
    io.err(
      `${vanished} stored file(s) were deleted while the backup ran (a purge or a deleted build). Builds removed in that time may be incomplete in this archive.`,
    );
  }
  if (leftOut.length > 0) {
    io.err(`Not in the archive, because they are not StoryShelf storage: ${leftOut.join(", ")}`);
  }
}

/** Run `fn` with a signal that SIGINT or SIGTERM aborts, so it can clean up before the exit. */
async function interruptible<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const release = onShutdownSignals((name) => {
    controller.abort(new Error(`interrupted by ${name}`));
  });
  try {
    return await fn(controller.signal);
  } catch (error) {
    // A stream reports an abort as its own error; the reason says more.
    controller.signal.throwIfAborted();
    throw error;
  } finally {
    release();
  }
}

/**
 * `backup`: one archive of the instance's SQLite database and local storage, while the server runs.
 * A `tool`: it only reads the instance. With `--keep` it then removes the oldest archives it wrote.
 */
export async function backup(ctx: CommandContext): Promise<number> {
  const { out, keep } = ctx.flags;
  if (out === undefined) throw new Error("--out <file or directory> is required");
  const createdAt = new Date().toISOString();
  const destination = await resolveDestination(out, createdAt, keep);
  const result = await withInstance(ctx, "tool", async ({ options }) => {
    const location = await locateData(options);
    return await interruptible(
      async (signal) =>
        await createBackup({ location, destination, createdAt, release: packageVersion(), signal }),
    );
  });
  report(result, ctx.io);
  if (keep !== undefined) {
    const removed = await rotateArchives(destination.dir, keep, destination.name);
    for (const name of removed) ctx.io.out(`Removed old archive ${name}`);
  }
  return 0;
}
