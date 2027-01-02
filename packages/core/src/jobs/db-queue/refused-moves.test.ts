/**
 * What the queue does when a job ends between a writer's read and its write (ADR 0046): the
 * transition tables refuse the write, the newer state stands, and the refusal is one debug line.
 */
import { describe, expect, it, vi } from "vitest";
import type { DatabaseAdapter } from "../../adapters/database.ts";
import type { Logger } from "../../logger.ts";
import { attemptRowId, CaptureJobModel } from "../../models/capture-job.ts";
import type { CaptureJobStatus } from "../../schema/capture-job.ts";
import { makeDatabase } from "../../test-helpers/fake-database.ts";
import { createDatabaseCaptureQueue } from "./index.ts";

const AT = "2026-01-01T00:00:00.000Z";

interface Patch {
  status?: string;
}

/** A queue whose write of `on` to a job row first lets `race` run, once. */
function racingQueue(options: { transactions: boolean }) {
  const { db } = makeDatabase();
  const clock = { now: Date.parse(AT) };
  const pending: { on?: CaptureJobStatus; race?: () => Promise<void> } = {};
  const before = async (values: Patch): Promise<void> => {
    if (pending.race === undefined || values.status !== pending.on) return;
    const { race } = pending;
    delete pending.race;
    await race();
  };
  const racing: DatabaseAdapter = {
    ...db,
    updateWhere: async (table, id, values, where) => {
      if (!id.includes(":")) await before(values as Patch);
      return await db.updateWhere(table, id, values, where);
    },
    transact: async (fn) => {
      // The race lands before the transaction takes the row, the last moment it can.
      await before({ status: pending.on });
      return await db.transact!(fn);
    },
  };
  if (!options.transactions) delete racing.transact;
  const debug = vi.fn();
  const info = vi.fn();
  const ended = vi.fn(async () => {});
  const queue = createDatabaseCaptureQueue(racing, {
    retries: 2,
    leaseMs: 1000,
    now: () => clock.now,
    logger: { debug, info, warn: vi.fn(), error: vi.fn() } as unknown as Logger,
    onEnded: ended,
  });
  const refusals = (): unknown[] =>
    debug.mock.calls.filter((call) => call[1] === "job status write refused").map((c) => c[0]);
  const raceOn = (on: CaptureJobStatus, race: () => Promise<void>): void => {
    Object.assign(pending, { on, race });
  };
  return { queue, peer: new CaptureJobModel(db), clock, ended, info, refusals, raceOn };
}

describe("a claim whose job ends before it is marked running", () => {
  it.each(["cancelled", "done"] as const)(
    "gives the claim back and leaves the job %s",
    async (end) => {
      const r = racingQueue({ transactions: true });
      const id = await r.queue.enqueueJob({ kind: "capture", buildId: "b1" });
      r.raceOn("running", async () => {
        await r.peer.finishJob(id, end, AT);
      });

      expect(await r.queue.poll()).toBeNull();

      expect(await r.peer.get(id)).toMatchObject({ status: end, attempt: 0 });
      expect((await r.peer.get(attemptRowId(id, 1)))?.status).toBe("expired");
      expect(r.refusals()).toEqual([{ jobId: id, refused: "running", status: end }]);
      r.clock.now += 10_000;
      expect(await r.queue.poll()).toBeNull();
    },
  );

  it("still claims the next job in the same poll", async () => {
    const r = racingQueue({ transactions: true });
    const first = await r.queue.enqueueJob({ id: "a", kind: "capture", buildId: "b1" });
    await r.queue.enqueueJob({ id: "b", kind: "capture", buildId: "b2" });
    r.raceOn("running", async () => {
      await r.peer.finishJob(first, "cancelled", AT);
    });
    expect((await r.queue.poll())?.jobId).toBe("b");
  });
});

describe("a settle whose job ended meanwhile", () => {
  it.each([true, false])(
    "keeps a cancelled job cancelled on ack (transactions: %s)",
    async (transactions) => {
      const r = racingQueue({ transactions });
      const id = await r.queue.enqueueJob({ kind: "capture", buildId: "b1", activeKey: "k" });
      const job = (await r.queue.poll())!;
      await r.peer.requestRerun(id, AT);
      r.raceOn("done", async () => {
        await r.peer.finishJob(id, "cancelled", AT);
      });

      await r.queue.ack(job);

      expect((await r.peer.get(id))?.status).toBe("cancelled");
      expect((await r.peer.get(job.receipt!))?.status).toBe("done");
      expect(r.refusals()).toEqual([{ jobId: id, refused: "done", status: "cancelled" }]);
      // A cancelled job tells the host nothing and hands its key to no successor.
      expect(r.ended).not.toHaveBeenCalled();
      expect(await r.peer.listActive(["capture"])).toEqual([]);
    },
  );

  it.each([true, false])(
    "keeps a job done when a final failure comes late (transactions: %s)",
    async (transactions) => {
      const r = racingQueue({ transactions });
      const id = await r.queue.enqueueJob({ kind: "capture", buildId: "b1", maxAttempts: 1 });
      const job = (await r.queue.poll())!;
      r.raceOn("failed", async () => {
        await r.peer.finishJob(id, "done", AT);
      });
      await r.queue.nack(job, { error: "boom" });
      expect(await r.peer.get(id)).toMatchObject({ status: "done", error: null });
      expect(r.refusals()).toEqual([{ jobId: id, refused: "failed", status: "done" }]);
    },
  );

  it("reports a refusal once when the adapter runs the transaction again", async () => {
    const { db } = makeDatabase();
    const refused = vi.fn();
    const again: DatabaseAdapter = {
      ...db,
      transact: async (fn) => {
        await db.transact!(fn);
        return await db.transact!(fn);
      },
    };
    const jobs = new CaptureJobModel(again, undefined, refused);
    await jobs.create({ id: "j1", kind: "capture", maxAttempts: 1 }, AT);
    await jobs.finishJob("j1", "cancelled", AT);
    await jobs.endJob("j1", { status: "done" }, AT);
    expect(refused).toHaveBeenCalledExactlyOnceWith({
      jobId: "j1",
      refused: "done",
      status: "cancelled",
    });
  });

  it("does not queue a job again once it is done", async () => {
    const r = racingQueue({ transactions: true });
    const id = await r.queue.enqueueJob({ kind: "capture", buildId: "b1" });
    const job = (await r.queue.poll())!;
    r.raceOn("queued", async () => {
      await r.peer.finishJob(id, "done", AT);
    });
    await r.queue.nack(job, { error: "flaky" });
    expect((await r.peer.get(id))?.status).toBe("done");
    expect(r.refusals()).toEqual([{ jobId: id, refused: "queued", status: "done" }]);
    expect(await r.queue.poll()).toBeNull();
  });

  it("does not rewrite a finished attempt as expired when its job is claimed again", async () => {
    const r = racingQueue({ transactions: true });
    const id = await r.queue.enqueueJob({ kind: "capture", buildId: "b1" });
    const job = (await r.queue.poll())!;
    await r.queue.ack(job);
    expect(await r.peer.finishAttempt(job.receipt!, "expired", AT)).toBe(false);
    expect((await r.peer.get(attemptRowId(id, 1)))?.status).toBe("done");
  });
});

describe("a holder whose lease was taken over (#1192)", () => {
  it("does not turn a failed job done, and records the finish on its own attempt", async () => {
    const r = racingQueue({ transactions: true });
    const id = await r.queue.enqueueJob({ kind: "capture", buildId: "b1", maxAttempts: 1 });
    const job = (await r.queue.poll())!;
    r.clock.now += 1001;
    expect(await r.queue.poll()).toBeNull();
    const failed = await r.peer.get(id);
    expect(failed?.status).toBe("failed");

    await r.queue.ack(job);

    expect(await r.peer.get(id)).toMatchObject({ status: "failed", error: failed?.error });
    expect((await r.peer.get(job.receipt!))?.status).toBe("done");
    expect(r.refusals()).toEqual([{ jobId: id, refused: "done", status: "failed" }]);
    expect(r.ended).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])(
    "is refused with one line that names both attempts (transactions: %s)",
    async (transactions) => {
      const r = racingQueue({ transactions });
      const id = await r.queue.enqueueJob({ kind: "capture", buildId: "b1" });
      const stale = (await r.queue.poll())!;
      r.clock.now += 1001;
      const current = (await r.queue.poll())!;

      await r.queue.ack(stale);

      const line = { jobId: id, refused: "done", status: "running" };
      expect(r.info.mock.calls.filter((call) => String(call[1]).includes("refused"))).toEqual([
        [
          { ...line, superseded: { attempt: 1, by: 2 } },
          "job status write refused: a later attempt holds the job",
        ],
      ]);
      expect(r.refusals()).toEqual([]);
      await r.queue.ack(current);
      expect((await r.peer.get(id))?.status).toBe("done");
    },
  );
});

describe("the previous release on the same table (its writes carry no attempt number)", () => {
  it("does not stop the holder it overwrote from ending the job, and is overwritten in turn", async () => {
    const r = racingQueue({ transactions: true });
    const id = await r.queue.enqueueJob({ kind: "capture", buildId: "b1" });
    await r.queue.poll();
    r.clock.now += 1001;
    const current = (await r.queue.poll())!;
    // The older release's late requeue, as its own UPDATE writes it: by status alone.
    await r.peer.requeue(id, AT, "late", AT);
    expect(await r.peer.get(id)).toMatchObject({ status: "queued", attempt: 2 });

    await r.queue.ack(current);

    expect(await r.peer.get(id)).toMatchObject({ status: "done", attempt: 2 });
    // And its late ack of a job we ended finds it ended.
    expect(await r.peer.finishJob(id, "failed", AT)).toBe(false);
  });
});
