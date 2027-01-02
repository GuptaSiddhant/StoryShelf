import { describe, expect, it } from "vitest";
import { makeDatabase } from "../test-helpers/fake-database.ts";
import { jobLifecycleContractSuite } from "../test-helpers/job-lifecycle-contract.ts";
import {
  ATTEMPT_STATUSES,
  attemptAllowedFrom,
  canMoveAttempt,
  canMoveJob,
  JOB_STATUSES,
  jobAllowedFrom,
  OPEN_JOB_STATUSES,
  TERMINAL_JOB_STATUSES,
} from "./job-lifecycle.ts";

describe("job lifecycle table", () => {
  it("derives the status lists the model used to maintain by hand", () => {
    expect(TERMINAL_JOB_STATUSES).toEqual(["done", "failed", "cancelled"]);
    expect(OPEN_JOB_STATUSES).toEqual(["queued", "running", "exhausting"]);
  });

  it("lists, for each status, the states a write of it may find", () => {
    expect(Object.fromEntries(JOB_STATUSES.map((to) => [to, jobAllowedFrom(to)]))).toEqual({
      queued: ["queued", "running"],
      running: ["queued", "running"],
      exhausting: ["queued", "running", "exhausting"],
      done: ["queued", "running", "exhausting", "done", "failed"],
      failed: ["queued", "running", "exhausting", "failed"],
      cancelled: ["queued", "running", "exhausting", "cancelled"],
    });
  });

  it("leaves a terminal job only through a late ack, and a cancelled one never", () => {
    const left = TERMINAL_JOB_STATUSES.flatMap((from) =>
      JOB_STATUSES.filter((to) => to !== from && canMoveJob(from, to)).map((to) => [from, to]),
    );
    expect(left).toEqual([["failed", "done"]]);
  });
});

describe("attempt lifecycle table", () => {
  it("lists, for each status, the states a write of it may find", () => {
    expect(Object.fromEntries(ATTEMPT_STATUSES.map((to) => [to, attemptAllowedFrom(to)]))).toEqual({
      running: [],
      done: ["running", "done", "expired"],
      failed: ["running", "failed"],
      expired: ["running", "expired"],
    });
  });

  it("never runs an attempt again", () => {
    expect(ATTEMPT_STATUSES.some((from) => canMoveAttempt(from, "running"))).toBe(false);
  });
});

jobLifecycleContractSuite("fake database", () => makeDatabase().db);
