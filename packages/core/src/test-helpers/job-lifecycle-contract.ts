/**
 * Shared job-lifecycle conformance tests (ADR 0046, decision 4): every `from × to` pair of job and
 * attempt statuses through `CaptureJobModel`. Each case runs against the adapter's own SQL, so
 * SQLite, PGlite, real Postgres and MySQL all prove the compare-and-set.
 */
import { describe, expect, it } from "vitest";
import type { DatabaseAdapter } from "../adapters/database.ts";
import {
  ATTEMPT_STATUSES,
  canMoveAttempt,
  canMoveJob,
  JOB_STATUSES,
  OPEN_JOB_STATUSES,
  TERMINAL_JOB_STATUSES,
  type JobEndStatus,
} from "../lifecycle/job-lifecycle.ts";
import { createShelfLogger } from "../logger.ts";
import { attemptRowId, CaptureJobModel, type RefusedMove } from "../models/capture-job.ts";
import type {
  CaptureAttemptStatus,
  CaptureJobRow,
  CaptureJobStatus,
} from "../schema/capture-job.ts";
import { ulid } from "../utils/ulid.ts";

/** The pair tests run dozens of seeded writes; PGlite needs more than vitest's 5 s default. */
const PAIR_TEST_TIMEOUT_MS = 60_000;

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-01T00:01:00.000Z";
const LEASE = "2026-01-01T00:05:00.000Z";

/** Build the adapter under test (sync or async factories both work). */
export type JobLifecycleDatabaseFactory = () => DatabaseAdapter | Promise<DatabaseAdapter>;

/** A model on a fresh adapter that records what it refused, and a job seeded on attempt 1. */
async function setUp(make: JobLifecycleDatabaseFactory) {
  const db = await make();
  await db.lifecycle?.setup({ config: {}, logger: createShelfLogger({ level: "silent" }) });
  const refusals: RefusedMove[] = [];
  const jobs = new CaptureJobModel(db, undefined, (move) => {
    refusals.push(move);
  });
  /** The one place a status is seeded without the table: the row must start in `status`. */
  const seed = async (id: string, status: string): Promise<void> => {
    await db.update(db.tables.captureJobs, id, { status: status as CaptureJobStatus });
  };
  /** A job whose attempt 1 runs, its rows in the given states; ids are unique per case. */
  const start = async (job: string, attempt = "running"): Promise<CaptureJobRow> => {
    const id = ulid();
    const row = await jobs.create({ id, kind: "capture", maxAttempts: 3, activeKey: id }, T0);
    await jobs.claim({ job: row, attempt: 1, owner: "a", leaseUntil: LEASE }, T0);
    await jobs.markRunning(id, 1, T0);
    await seed(id, job);
    await seed(attemptRowId(id, 1), attempt);
    refusals.length = 0;
    return (await jobs.get(id))!;
  };
  return { jobs, refusals, start };
}

type Fixture = Awaited<ReturnType<typeof setUp>>;

/** Write `to` on a job the way its writer does; resolves to whether the write applied. */
async function moveJob(jobs: CaptureJobModel, id: string, to: CaptureJobStatus): Promise<boolean> {
  if (to === "queued") return await jobs.requeue(id, T1, "flaky", T1);
  if (to === "running") return await jobs.markRunning(id, 2, T1);
  if (to === "exhausting") return await jobs.markExhausting(id, 4, "lease", T1);
  return await jobs.finishJob(id, to, T1);
}

/** `stamped`: an end in a transaction stamps `updatedAt` to take the row, and writes no more. */
async function expectJobMove(
  f: Fixture,
  pair: { from: CaptureJobStatus; to: CaptureJobStatus; allowed: boolean; stamped?: boolean },
  write: (id: string) => Promise<boolean>,
): Promise<void> {
  const { from, to, allowed } = pair;
  const before = await f.start(from);
  const applied = await write(before.id);
  const after = await f.jobs.get(before.id);
  const label = `${from} → ${to}`;
  expect(applied, label).toBe(allowed);
  expect(after?.status, label).toBe(allowed ? to : from);
  if (!allowed) {
    const expected = pair.stamped === true ? { ...before, updatedAt: after?.updatedAt } : before;
    expect(after, `${label} leaves the row unchanged`).toEqual(expected);
  }
  expect(f.refusals, label).toEqual(
    allowed ? [] : [{ jobId: before.id, refused: to, status: from }],
  );
}

const JOB_PAIRS = JOB_STATUSES.flatMap((from) => JOB_STATUSES.map((to) => ({ from, to })));
const ATTEMPT_PAIRS = ATTEMPT_STATUSES.flatMap((from) =>
  ATTEMPT_STATUSES.map((to) => ({ from, to })),
);

function isEnd(status: CaptureJobStatus): status is JobEndStatus {
  return TERMINAL_JOB_STATUSES.includes(status);
}

function jobPairCases(make: JobLifecycleDatabaseFactory): void {
  it(
    "applies every allowed job move and refuses every other, leaving the row unchanged",
    async () => {
      const f = await setUp(make);
      expect(JOB_PAIRS).toHaveLength(JOB_STATUSES.length ** 2);
      for (const { from, to } of JOB_PAIRS) {
        const pair = { from, to, allowed: canMoveJob(from, to) };
        // oxlint-disable-next-line no-await-in-loop -- each pair needs its own seeded row
        await expectJobMove(f, pair, async (id) => await moveJob(f.jobs, id, to));
      }
    },
    PAIR_TEST_TIMEOUT_MS,
  );

  it(
    "checks the same pairs when a job ends in a transaction",
    async () => {
      const f = await setUp(make);
      for (const { from, to } of JOB_PAIRS) {
        if (!isEnd(to)) continue;
        // oxlint-disable-next-line no-await-in-loop -- each pair needs its own seeded row
        await expectJobMove(
          f,
          { from, to, allowed: canMoveJob(from, to), stamped: true },
          async (id) => {
            const ended = await f.jobs.endJob(id, { status: to }, T1);
            // No transactions on this database: the two-step end above is its only path.
            return ended === null ? await f.jobs.finishJob(id, to, T1) : ended.applied;
          },
        );
      }
    },
    PAIR_TEST_TIMEOUT_MS,
  );

  it(
    "ends only an open job when asked to, and hands back only a running one",
    async () => {
      const f = await setUp(make);
      for (const from of JOB_STATUSES) {
        // oxlint-disable-next-line no-await-in-loop -- each state needs its own seeded rows
        const open = await f.start(from);
        // oxlint-disable-next-line no-await-in-loop
        await f.jobs.finishOpenJob(open.id, "failed", T1);
        const expected = OPEN_JOB_STATUSES.includes(from) ? "failed" : from;
        // oxlint-disable-next-line no-await-in-loop
        expect((await f.jobs.get(open.id))?.status, `${from} → failed`).toBe(expected);

        // oxlint-disable-next-line no-await-in-loop
        const held = await f.start(from);
        // oxlint-disable-next-line no-await-in-loop
        const back = await f.jobs.handBack(held.id, 1, T1, T1);
        expect(back, `${from} handed back`).toBe(from === "running");
        // oxlint-disable-next-line no-await-in-loop
        expect((await f.jobs.get(held.id))?.status).toBe(from === "running" ? "queued" : from);
      }
    },
    PAIR_TEST_TIMEOUT_MS,
  );
}

/** End attempt 1 of `job` as its writer does; nothing moves an attempt to `running` but its insert. */
async function moveAttempt(
  f: Fixture,
  job: CaptureJobRow,
  to: CaptureAttemptStatus,
): Promise<boolean> {
  return to === "running"
    ? await f.jobs.claim({ job, attempt: 1, owner: "b", leaseUntil: LEASE }, T1)
    : await f.jobs.finishAttempt(attemptRowId(job.id, 1), to, T1);
}

function attemptPairCases(make: JobLifecycleDatabaseFactory): void {
  it(
    "applies every allowed attempt move and refuses every other, leaving the row unchanged",
    async () => {
      const f = await setUp(make);
      expect(ATTEMPT_PAIRS).toHaveLength(ATTEMPT_STATUSES.length ** 2);
      for (const { from, to } of ATTEMPT_PAIRS) {
        const allowed = canMoveAttempt(from, to);
        const label = `${from} → ${to}`;
        // oxlint-disable-next-line no-await-in-loop -- each pair needs its own seeded row
        const job = await f.start("running", from);
        const id = attemptRowId(job.id, 1);
        // oxlint-disable-next-line no-await-in-loop
        const before = await f.jobs.get(id);
        // oxlint-disable-next-line no-await-in-loop
        expect(await moveAttempt(f, job, to), label).toBe(allowed);
        // oxlint-disable-next-line no-await-in-loop
        const after = await f.jobs.get(id);
        expect(after?.status, label).toBe(allowed ? to : from);
        if (!allowed) expect(after, `${label} leaves the row unchanged`).toEqual(before);
      }
    },
    PAIR_TEST_TIMEOUT_MS,
  );

  it("ends the job but keeps an attempt that was taken over, when its late failure ends both", async () => {
    const f = await setUp(make);
    const job = await f.start("running", "expired");
    const attempt = { id: attemptRowId(job.id, 1), status: "failed" as const, error: "late" };
    const ended = await f.jobs.endJob(job.id, { status: "failed", attempt }, T1);
    if (ended === null) return; // No transactions: the two writes are the pairs above.

    expect(ended.applied).toBe(true);
    expect((await f.jobs.get(job.id))?.status).toBe("failed");
    expect(await f.jobs.get(attempt.id)).toMatchObject({ status: "expired", error: null });
    expect(f.refusals).toEqual([
      { jobId: job.id, attemptId: attempt.id, refused: "failed", status: "expired" },
    ]);
  });
}

/** Run the job and attempt lifecycle contract against a factory. */
export function jobLifecycleContractSuite(label: string, make: JobLifecycleDatabaseFactory): void {
  describe(`job lifecycle contract: ${label}`, () => {
    jobPairCases(make);
    attemptPairCases(make);

    it("leaves a status this release does not know alone, without throwing (ADR 0053)", async () => {
      const f = await setUp(make);
      const job = await f.start("paused", "parked");
      const before = [await f.jobs.get(job.id), await f.jobs.get(attemptRowId(job.id, 1))];
      for (const to of JOB_STATUSES) {
        // oxlint-disable-next-line no-await-in-loop -- one row, one write at a time
        expect(await moveJob(f.jobs, job.id, to), `paused → ${to}`).toBe(false);
      }
      expect(await f.jobs.finishAttempt(attemptRowId(job.id, 1), "expired", T1)).toBe(false);
      expect([await f.jobs.get(job.id), await f.jobs.get(attemptRowId(job.id, 1))]).toEqual(before);
    });

    it("refuses a write on a row that is gone", async () => {
      const f = await setUp(make);
      const id = ulid();
      expect(await f.jobs.markRunning(id, 1, T1)).toBe(false);
      expect(f.refusals).toEqual([{ jobId: id, refused: "running", status: null }]);
    });
  });
}
