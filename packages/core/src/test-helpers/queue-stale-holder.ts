/**
 * Two holders of one job (#1192): the older one's lease ran out, another instance runs the job, and
 * the older one settles it late, before or after the newer one does. Its write carries its attempt
 * number, so it changes nothing. Part of {@link databaseQueueMultiInstanceSuite}, so every database
 * proves the fence in its own SQL.
 */
import { expect, it } from "vitest";
import type { PollableJob } from "../adapters/capture-queue.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import {
  createDatabaseCaptureQueue,
  type DatabaseCaptureQueue,
  type DatabaseJob,
} from "../jobs/db-queue/index.ts";
import { CaptureJobModel } from "../models/capture-job.ts";
import type { CaptureJobRow } from "../schema/capture-job.ts";

const LEASE_MS = 60_000;

type Settle = (queue: DatabaseCaptureQueue, job: PollableJob) => Promise<void>;

/** Every way a holder settles its job. */
const SETTLES: readonly (readonly [string, Settle])[] = [
  ["ack", async (queue, job) => await queue.ack(job)],
  ["retry nack", async (queue, job) => await queue.nack(job, { requeue: true, error: "late" })],
  ["final nack", async (queue, job) => await queue.nack(job, { requeue: false, error: "late" })],
  ["hand-back", async (queue, job) => await queue.handBack?.(job, { delayMs: 0 })],
];

/** Runs something right before the older instance's next conditional write or transaction, once. */
interface Race {
  run?: (() => Promise<void>) | undefined;
}

/** `db`, whose next conditional write or transaction lets `race` go first: the last moment it can. */
function racing(db: DatabaseAdapter, race: Race): DatabaseAdapter {
  const first = async (): Promise<void> => {
    const { run } = race;
    race.run = undefined;
    await run?.();
  };
  const late: Partial<DatabaseAdapter> = {
    updateWhere: async (table, id, values, where) => {
      await first();
      return await db.updateWhere(table, id, values, where);
    },
    ...(db.transact === undefined
      ? {}
      : {
          transact: async (fn) => {
            await first();
            return await db.transact!(fn);
          },
        }),
  };
  return Object.assign(Object.create(db) as DatabaseAdapter, late);
}

interface Pair {
  race: Race;
  older: DatabaseCaptureQueue;
  newer: DatabaseCaptureQueue;
  model: CaptureJobModel;
  ended: string[];
  advance: () => void;
  buildId: string;
}

/** Two instances on one database. */
async function pair(makeDb: () => DatabaseAdapter | Promise<DatabaseAdapter>): Promise<Pair> {
  const db = await makeDb();
  const race: Race = {};
  const clock = { now: Date.now() };
  const ended: string[] = [];
  const queueOf = (owner: string, adapter: DatabaseAdapter): DatabaseCaptureQueue =>
    createDatabaseCaptureQueue(adapter, {
      leaseMs: LEASE_MS,
      retries: 2,
      owner,
      now: () => clock.now,
      // oxlint-disable-next-line eslint/require-await -- the hook is async by contract
      onEnded: async (job) => {
        ended.push(job.jobId);
      },
    });
  return {
    race,
    older: queueOf("older", racing(db, race)),
    newer: queueOf("newer", db),
    model: new CaptureJobModel(db),
    ended,
    advance: () => {
      clock.now += LEASE_MS + 1;
    },
    buildId: `stale-${String(clock.now)}-${Math.random().toString(36).slice(2, 8)}`,
  };
}

/** Claim the job of `buildId`; a shared live database may hold other cases' leftovers first. */
async function claim(queue: DatabaseCaptureQueue, buildId: string): Promise<DatabaseJob> {
  for (let tries = 0; tries < 50; tries += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential polls are the point
    const job = await queue.poll();
    if (job?.buildId === buildId) return job;
    // oxlint-disable-next-line eslint/no-await-in-loop -- see above
    if (job !== null) await queue.ack(job);
  }
  throw new Error("job not claimed");
}

/** A single-flight job that the older instance lost and the newer one runs as attempt 2. */
async function takenOver(p: Pair): Promise<{ stale: DatabaseJob; current: DatabaseJob }> {
  await p.older.enqueueJob({ kind: "capture", buildId: p.buildId, activeKey: p.buildId });
  const stale = await claim(p.older, p.buildId);
  p.advance();
  const current = await claim(p.newer, p.buildId);
  expect([stale.attempt, current.attempt]).toEqual([1, 2]);
  return { stale, current };
}

/** The row without `updatedAt`, which a refused end in a transaction stamps to take the row. */
function settled(row: CaptureJobRow | null): Partial<CaptureJobRow> {
  const { updatedAt: _stamp, ...rest } = row!;
  return rest;
}

type MakeDatabase = () => DatabaseAdapter | Promise<DatabaseAdapter>;

/** Register the cases in the calling `describe`. */
export function staleHolderCases(makeDb: MakeDatabase, timeoutMs?: number): void {
  lateSettleCases(makeDb, timeoutMs);
  takeoverRaceCases(makeDb, timeoutMs);
}

function lateSettleCases(makeDb: MakeDatabase, timeoutMs?: number): void {
  it.each(SETTLES)(
    "changes nothing when an older holder's %s lands while the newer one runs",
    async (_name, settle) => {
      const p = await pair(makeDb);
      const { stale, current } = await takenOver(p);
      await p.newer.enqueueJob({ kind: "capture", buildId: p.buildId, activeKey: p.buildId });
      const before = settled(await p.model.get(current.jobId));

      await settle(p.older, stale);

      expect(settled(await p.model.get(current.jobId))).toEqual(before);
      expect(before).toMatchObject({ status: "running", attempt: 2, activeKey: p.buildId });
      expect(await p.newer.extend(current)).toBe("ok");
      expect(p.ended).not.toContain(current.jobId);
      // The newer run still ends the job, and the request that came meanwhile gets one successor.
      await p.newer.ack(current);
      expect((await p.model.get(current.jobId))?.status).toBe("done");
      expect(p.ended.filter((id) => id === current.jobId)).toHaveLength(1);
      await p.newer.ack(await claim(p.newer, p.buildId));
      expect(await p.model.listForBuild(p.buildId)).toHaveLength(2);
    },
    timeoutMs,
  );

  it.each(
    SETTLES.flatMap(([name, settle]) => [
      ["done", name, settle] as const,
      ["failed", name, settle] as const,
    ]),
  )(
    "keeps the newer holder's outcome (%s) when an older holder's %s lands after it",
    async (outcome, _name, settle) => {
      const p = await pair(makeDb);
      const { stale, current } = await takenOver(p);
      await (outcome === "done"
        ? p.newer.ack(current)
        : p.newer.nack(current, { requeue: false, error: "broken story" }));
      const before = settled(await p.model.get(current.jobId));
      expect(before.status).toBe(outcome);
      const told = [...p.ended];

      await settle(p.older, stale);

      expect(settled(await p.model.get(current.jobId))).toEqual(before);
      expect(p.ended).toEqual(told);
    },
    timeoutMs,
  );
}

/** The takeover lands between the older instance's own checks and its write, so only the write can tell. */
function takeoverRaceCases(makeDb: MakeDatabase, timeoutMs?: number): void {
  it.each(SETTLES)(
    "refuses an older holder's %s when the job is taken over right before its write",
    async (_name, settle) => {
      const p = await pair(makeDb);
      await p.older.enqueueJob({ kind: "capture", buildId: p.buildId });
      const stale = await claim(p.older, p.buildId);
      let current: DatabaseJob | undefined;
      p.race.run = async () => {
        p.advance();
        current = await claim(p.newer, p.buildId);
      };

      await settle(p.older, stale);

      expect(current?.attempt).toBe(2);
      expect(await p.model.get(stale.jobId)).toMatchObject({ status: "running", attempt: 2 });
      expect(await p.newer.inspect(current!)).toBe("ok");
      expect(p.ended).not.toContain(stale.jobId);
    },
    timeoutMs,
  );

  it(
    "gives a claim back when a later attempt was marked running first",
    async () => {
      const p = await pair(makeDb);
      await p.older.enqueueJob({ kind: "capture", buildId: p.buildId });
      let current: DatabaseJob | undefined;
      // The older instance inserted attempt 1 and stalls past its lease before it marks the job.
      p.race.run = async () => {
        p.advance();
        current = await claim(p.newer, p.buildId);
      };

      expect(await p.older.poll()).toBeNull();

      expect(current?.attempt).toBe(2);
      expect(await p.model.get(current!.jobId)).toMatchObject({ status: "running", attempt: 2 });
      expect(await p.newer.inspect(current!)).toBe("ok");
    },
    timeoutMs,
  );
}
