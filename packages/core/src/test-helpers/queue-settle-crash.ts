/**
 * An instance that dies while it settles a job (#1192): between any two of its writes, the job must
 * stay one that somebody picks up again, never `running` with no attempt whose lease can run out.
 * Part of {@link databaseQueueMultiInstanceSuite}, with the adapter's transactions and without.
 */
import { expect, it } from "vitest";
import type { PollableJob } from "../adapters/capture-queue.ts";
import type { DatabaseAdapter, TxStore } from "../adapters/database.ts";
import {
  createDatabaseCaptureQueue,
  type DatabaseCaptureQueue,
  type DatabaseJob,
} from "../jobs/db-queue/index.ts";
import { CaptureJobModel } from "../models/capture-job.ts";

const LEASE_MS = 60_000;

/** More writes than any settle makes; the loop ends at the first run that was not cut short. */
const MAX_WRITES = 12;

type MakeDatabase = () => DatabaseAdapter | Promise<DatabaseAdapter>;
type Settle = (queue: DatabaseCaptureQueue, job: PollableJob) => Promise<void>;

/** Every way a holder settles its job; a cancelled one has its cancel asked for first. */
const SETTLES: readonly (readonly [string, Settle])[] = [
  ["ack", async (queue, job) => await queue.ack(job)],
  ["retry nack", async (queue, job) => await queue.nack(job, { requeue: true, error: "boom" })],
  ["final nack", async (queue, job) => await queue.nack(job, { requeue: false, error: "boom" })],
  ["cancelled nack", async (queue, job) => await queue.nack(job, { requeue: false })],
  ["hand-back", async (queue, job) => await queue.handBack?.(job, { delayMs: 0 })],
];

/** How many more writes the process makes before it dies; null while it is well. */
interface Life {
  left: number | null;
}

/** `db` as a process sees it that dies after `life.left` more writes: every later write throws. */
function mortal(db: DatabaseAdapter, life: Life, transactions: boolean): DatabaseAdapter {
  const spend = (): void => {
    if (life.left === null) return;
    if (life.left === 0) throw new Error("process died");
    life.left -= 1;
  };
  const writesOf = (store: TxStore): Pick<TxStore, "insert" | "update" | "remove"> => ({
    insert: async (table, values) => {
      spend();
      return await store.insert(table, values);
    },
    update: async (table, id, values) => {
      spend();
      return await store.update(table, id, values);
    },
    remove: async (table, id) => {
      spend();
      await store.remove(table, id);
    },
  });
  const { transact } = db;
  // A death inside a transaction rolls it back, as a lost connection does.
  const mortalTransact = async <R>(fn: (tx: TxStore) => Promise<R>): Promise<R> =>
    (await transact!.call(db, async (tx) => {
      return await fn(Object.assign(Object.create(tx) as TxStore, writesOf(tx)));
    })) as R;
  const own: Partial<DatabaseAdapter> = {
    ...writesOf(db),
    updateWhere: async (table, id, values, where) => {
      spend();
      return await db.updateWhere(table, id, values, where);
    },
    transact: transactions && transact !== undefined ? mortalTransact : undefined,
  };
  return Object.assign(Object.create(db) as DatabaseAdapter, own);
}

/** Claim the job of `buildId`, or null when nothing of it can be claimed. */
async function claim(queue: DatabaseCaptureQueue, buildId: string): Promise<DatabaseJob | null> {
  for (let tries = 0; tries < 50; tries += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential polls are the point
    const job = await queue.poll();
    if (job === null || job.buildId === buildId) return job;
    // oxlint-disable-next-line eslint/no-await-in-loop -- clear a leftover of another case
    await queue.ack(job);
  }
  return null;
}

/** Settle a claimed job in a process that dies after `writes` writes; whether it got to the end. */
async function settleAndDie(
  makeDb: MakeDatabase,
  how: { name: string; settle: Settle; writes: number; transactions: boolean },
): Promise<boolean> {
  const db = await makeDb();
  const clock = { now: Date.now() };
  const life: Life = { left: null };
  const options = { leaseMs: LEASE_MS, retries: 2, now: () => clock.now };
  const dying = createDatabaseCaptureQueue(mortal(db, life, how.transactions), options);
  const other = createDatabaseCaptureQueue(db, options);
  const buildId = `crash-${String(clock.now)}-${Math.random().toString(36).slice(2, 8)}`;
  await dying.enqueueJob({ kind: "capture", buildId });
  const job = (await claim(dying, buildId))!;
  const model = new CaptureJobModel(db);
  if (how.name === "cancelled nack") await model.flagCancel(job.jobId, new Date().toISOString());

  life.left = how.writes;
  const finished = await how.settle(dying, job).then(
    () => true,
    () => false,
  );

  // Past the lease and the longest backoff: another instance gets the job, or it has ended.
  clock.now += 2 * LEASE_MS;
  const next = await claim(other, buildId);
  const row = await model.get(job.jobId);
  const ended = ["done", "failed", "cancelled"].includes(row?.status ?? "");
  expect({ writes: how.writes, recovered: ended || next?.jobId === job.jobId }).toEqual({
    writes: how.writes,
    recovered: true,
  });
  if (next !== null) await other.ack(next);
  return finished;
}

/** Register the cases in the calling `describe`. */
export function settleCrashCases(makeDb: MakeDatabase, timeoutMs?: number): void {
  it.each(
    SETTLES.flatMap(([name, settle]) => [
      [name, "the adapter's transactions", settle, true] as const,
      [name, "no transactions", settle, false] as const,
    ]),
  )(
    "recovers a job whose holder died between the writes of its %s, with %s",
    async (name, _with, settle, transactions) => {
      for (let writes = 0; writes < MAX_WRITES; writes += 1) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- one more write survives each time
        if (await settleAndDie(makeDb, { name, settle, writes, transactions })) return;
      }
      throw new Error("the settle never ran to its end");
    },
    timeoutMs,
  );
}
