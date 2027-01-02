/** Put the restored data in place of the old, or put everything back. */
import { existsSync } from "node:fs";
import { link, mkdir, rename, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { clearRestoreMarker, restoreMarker, writeRestoreMarker } from "../../restore-marker.ts";
import { syncDirectory } from "../../sync-directory.ts";
import type { DataLocation } from "./data-location.ts";

/** What to move. Everything staged is on the file system it goes to, so a move is a rename. */
export interface SwapPlan {
  location: DataLocation;
  /** The restored database file and the directory that holds the restored storage directories. */
  staged: DataLocation;
  /** Top-level storage directories to move aside. */
  oldDirectories: readonly string[];
  /** Top-level storage directories to move in. */
  newDirectories: readonly string[];
  /** Keep the old database file: it has tables. */
  keepDatabase: boolean;
  /** The name of the directories that keep the old data, beside where it was. */
  asideName: string;
}

interface Step {
  undo: () => Promise<void>;
  /** What to do by hand if `undo` fails. */
  byHand: string;
}

/** Where the old data goes: in the storage directory, and beside the database. */
function asideOf(plan: SwapPlan): DataLocation {
  return {
    storage: join(plan.location.storage, plan.asideName),
    database: join(dirname(plan.location.database), plan.asideName),
  };
}

/** Rename, and remember how to take it back. */
async function move(from: string, to: string, steps: Step[]): Promise<void> {
  await rename(from, to);
  steps.push({
    undo: async () => {
      await rename(to, from);
    },
    byHand: `move ${to} back to ${from}`,
  });
}

/**
 * Keep the old database under a second name, so that the rename that follows replaces it in one step
 * and a server never finds no database. Where the file system has no hard links it is moved instead.
 */
async function keepOldDatabase(file: string, aside: string, steps: Step[]): Promise<void> {
  try {
    await link(file, aside);
    steps.push({
      undo: async () => {
        await rm(aside);
      },
      byHand: `delete ${aside}, a second name of ${file}`,
    });
  } catch {
    await move(file, aside, steps);
  }
}

/** A log left beside the old database would be applied to the new one. */
function refuseLeftoverLog(database: string): void {
  const log = ["-wal", "-journal"].map((end) => database + end).find((path) => existsSync(path));
  if (log !== undefined) throw new Error(`${log} is still there, so the database is in use`);
}

/** Move the old storage directories aside and the new ones in. */
async function swapStorage(plan: SwapPlan, aside: string, steps: Step[]): Promise<void> {
  const { location, staged, oldDirectories, newDirectories } = plan;
  if (oldDirectories.length > 0) await mkdir(aside, { recursive: true });
  for (const name of oldDirectories) {
    // oxlint-disable-next-line no-await-in-loop -- each step must be undone in reverse order
    await move(join(location.storage, name), join(aside, name), steps);
  }
  for (const name of newDirectories) {
    // oxlint-disable-next-line no-await-in-loop -- as above
    await move(join(staged.storage, name), join(location.storage, name), steps);
  }
}

/** Keep the old database, then replace it in one rename. */
async function swapDatabase(plan: SwapPlan, aside: string, steps: Step[]): Promise<void> {
  const { database } = plan.location;
  refuseLeftoverLog(database);
  if (plan.keepDatabase) {
    await mkdir(aside, { recursive: true });
    await keepOldDatabase(database, join(aside, basename(database)), steps);
  }
  await rename(plan.staged.database, database);
}

/** Undo `steps`, last first. Returns what has to be done by hand. */
async function undoAll(steps: readonly Step[]): Promise<string[]> {
  const failed: string[] = [];
  for (const { undo, byHand } of steps.toReversed()) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- in reverse order, one at a time
      await undo();
    } catch {
      failed.push(byHand);
    }
  }
  return failed;
}

/** Remove the directories for the old data when nothing is in them. */
async function removeEmpty(aside: DataLocation): Promise<void> {
  for (const dir of new Set([aside.storage, aside.database])) {
    // oxlint-disable-next-line no-await-in-loop -- two at most; `rmdir` fails on one that holds data
    await rmdir(dir).catch(() => {});
  }
}

/** Flush every directory the swap renamed in, so the renames are on disk before the marker goes. */
async function syncMoved(location: DataLocation, aside: DataLocation): Promise<void> {
  const database = dirname(location.database);
  for (const dir of new Set([location.storage, database, aside.storage, aside.database])) {
    // oxlint-disable-next-line no-await-in-loop -- four at most
    await syncDirectory(dir);
  }
}

/**
 * Undo `steps` after `cause`; the error to throw says whether the old data is back. The marker goes
 * only when it is, and when this run wrote it: an earlier killed restore's mix is still a mix.
 */
async function rollBack(
  plan: SwapPlan,
  steps: readonly Step[],
  cause: unknown,
  ownMarker: boolean,
): Promise<Error> {
  const byHand = await undoAll(steps);
  const aside = asideOf(plan);
  if (byHand.length === 0 && ownMarker) {
    await syncMoved(plan.location, aside);
    // One that stays makes the next start name it; the restore's own error matters more here.
    await clearRestoreMarker(plan.location.database).catch(() => {});
  }
  await removeEmpty(aside);
  const reason = (cause as Error).message;
  const marker = restoreMarker(plan.location.database);
  const outcome =
    byHand.length === 0
      ? "The old data is back in place"
      : `The old data could not all be put back. Do not start the server; first, in this order: ${[...byHand, `delete ${marker}`].join("; ")}`;
  return new Error(`${reason}. ${outcome}`, { cause });
}

/** The swap took effect: put it on disk, then remove the marker. */
async function finish(plan: SwapPlan): Promise<void> {
  await syncMoved(plan.location, asideOf(plan));
  try {
    await clearRestoreMarker(plan.location.database);
  } catch (error) {
    const marker = restoreMarker(plan.location.database);
    throw new Error(
      `The data is restored, but ${marker} could not be deleted (${(error as Error).message}). Delete it before starting the server`,
      { cause: error },
    );
  }
}

/**
 * Replace the old data with the staged data. The old data is moved aside, never deleted; returns the
 * directories that hold it. When a step fails, the steps before it are undone and the error thrown:
 * the instance is as it was. If even that fails, the error lists what to move back by hand. A marker
 * beside the database covers the whole swap, so a process killed in it leaves the server refusing.
 */
export async function swapData(plan: SwapPlan): Promise<string[]> {
  const aside = asideOf(plan);
  const ownMarker = await writeRestoreMarker(plan.location.database);
  const steps: Step[] = [];
  try {
    await swapStorage(plan, aside.storage, steps);
    // Last: this rename is the moment the restore takes effect.
    await swapDatabase(plan, aside.database, steps);
  } catch (error) {
    throw await rollBack(plan, steps, error, ownMarker);
  }
  await finish(plan);
  return [...new Set([aside.storage, aside.database])].filter((dir) => existsSync(dir));
}
