/**
 * Shared run-lifecycle conformance tests (ADR 0046): every `from × to` pair of `capture_attempts`
 * statuses through `CaptureAttemptModel`. Each case runs against the adapter's own SQL, so SQLite,
 * PGlite, real Postgres and MySQL all prove the compare-and-set.
 */
import { describe, expect, it } from "vitest";
import type { JobStatus } from "../adapters/capture-queue.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { canMoveRun, OPEN_RUN_STATUSES, RUN_STATUSES } from "../lifecycle/run-lifecycle.ts";
import { createShelfLogger } from "../logger.ts";
import { CaptureAttemptModel } from "../models/capture-attempt.ts";
import type { CaptureAttempt } from "../schema/capture-attempt.ts";
import { createTestBuild, createTestProject } from "./create-project.ts";

/** The pair test runs dozens of seeded writes; PGlite needs more than vitest's 5 s default. */
const PAIR_TEST_TIMEOUT_MS = 60_000;

const T0 = "2026-01-01T00:00:00.000Z";
const COUNTS = { storyCount: 2, failedCount: 1 };

/** Build the adapter under test (sync or async factories both work). */
export type RunLifecycleDatabaseFactory = () => DatabaseAdapter | Promise<DatabaseAdapter>;

/** A model on a fresh adapter, and a way to seed a run in a given state. */
async function setUp(make: RunLifecycleDatabaseFactory) {
  const db = await make();
  await db.lifecycle?.setup({ config: {}, logger: createShelfLogger({ level: "silent" }) });
  const project = await createTestProject(db, db.tables);
  const runs = new CaptureAttemptModel(db);
  const read = async (id: string): Promise<CaptureAttempt | null> =>
    (await db.get(db.tables.captureAttempts, id)) as unknown as CaptureAttempt | null;
  /** The one place a status is seeded without the table: the row must start in `status`. */
  const start = async (status: string): Promise<CaptureAttempt> => {
    const build = await createTestBuild(db, db.tables, project.id);
    const { id } = await runs.startAttempt(project.id, build.id);
    await db.update(db.tables.captureAttempts, id, {
      status: status as JobStatus,
      updatedAt: T0,
    });
    return (await read(id))!;
  };
  return { runs, read, start };
}

/** Write `to` the way its writer does; only `startAttempt` writes `queued`, and it inserts. */
async function move(
  runs: CaptureAttemptModel,
  id: string,
  to: Exclude<JobStatus, "queued">,
): Promise<CaptureAttempt> {
  return to === "running"
    ? await runs.markRunning(id)
    : await runs.markFinished(id, to, "late", COUNTS);
}

const PAIRS = RUN_STATUSES.flatMap((from) =>
  RUN_STATUSES.filter((to) => to !== "queued").map((to) => ({ from, to })),
);

function pairCases(make: RunLifecycleDatabaseFactory): void {
  it(
    "applies every allowed run move and refuses every other, leaving the row unchanged",
    async () => {
      const f = await setUp(make);
      expect(PAIRS).toHaveLength(RUN_STATUSES.length * (RUN_STATUSES.length - 1));
      for (const { from, to } of PAIRS) {
        const label = `${from} → ${to}`;
        const allowed = canMoveRun(from, to);
        // oxlint-disable-next-line no-await-in-loop -- each pair needs its own seeded row
        const before = await f.start(from);
        // oxlint-disable-next-line no-await-in-loop
        const answered = await move(f.runs, before.id, to);
        // oxlint-disable-next-line no-await-in-loop
        const after = await f.read(before.id);
        expect(answered, `${label} answers with the row`).toEqual(after);
        expect(after?.status, label).toBe(allowed ? to : from);
        if (allowed) expect(after?.updatedAt, label).not.toBe(before.updatedAt);
        else expect(after, `${label} leaves the row unchanged`).toEqual(before);
      }
    },
    PAIR_TEST_TIMEOUT_MS,
  );

  it(
    "closes only an open run when asked to close one that is open",
    async () => {
      const f = await setUp(make);
      for (const from of RUN_STATUSES) {
        // oxlint-disable-next-line no-await-in-loop -- each state needs its own seeded row
        const before = await f.start(from);
        // oxlint-disable-next-line no-await-in-loop
        const closed = await f.runs.closeIfOpen(before.id, "failed", "crash", COUNTS);
        const open = OPEN_RUN_STATUSES.includes(from);
        expect(closed?.status ?? null, `${from} closed`).toBe(open ? "failed" : null);
        // oxlint-disable-next-line no-await-in-loop
        const after = await f.read(before.id);
        if (!open) expect(after, `${from} left unchanged`).toEqual(before);
      }
    },
    PAIR_TEST_TIMEOUT_MS,
  );
}

/** Run the `capture_attempts` lifecycle contract against a factory. */
export function runLifecycleContractSuite(label: string, make: RunLifecycleDatabaseFactory): void {
  describe(`run lifecycle contract: ${label}`, () => {
    pairCases(make);

    it("keeps the result of a run that ends between closeOthers' list and its write", async () => {
      const f = await setUp(make);
      const run = await f.start("running");
      const list = f.runs.listByBuild.bind(f.runs);
      f.runs.listByBuild = async (buildId) => {
        const listed = await list(buildId);
        await f.runs.markFinished(run.id, "completed", undefined, COUNTS);
        return listed;
      };

      expect(await f.runs.closeOthers(run.buildId, null, "superseded")).toBe(0);
      expect(await f.read(run.id)).toMatchObject({ status: "completed", error: null, ...COUNTS });
    });

    it("leaves a status this release does not know alone, without throwing (ADR 0053)", async () => {
      const f = await setUp(make);
      const before = await f.start("paused");
      for (const { to } of PAIRS) {
        // oxlint-disable-next-line no-await-in-loop -- one row, one write at a time
        await move(f.runs, before.id, to);
      }
      expect(await f.read(before.id)).toEqual(before);
    });

    it("does not throw on a row that is gone", async () => {
      const f = await setUp(make);
      expect(await f.runs.markRunning("missing")).toBeNull();
    });
  });
}
