import { describe, expect, it } from "vitest";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { runLifecycleContractSuite } from "../test-helpers/run-lifecycle-contract.ts";
import { RUN_STATUSES, runAllowedFrom } from "./run-lifecycle.ts";

describe("run lifecycle", () => {
  it("lists the states each status may be written from", () => {
    expect(Object.fromEntries(RUN_STATUSES.map((to) => [to, runAllowedFrom(to)]))).toEqual({
      queued: [],
      running: ["queued", "running", "failed"],
      completed: ["queued", "running", "completed", "failed"],
      failed: ["queued", "running", "completed", "failed"],
      cancelled: ["queued", "running", "completed", "failed", "cancelled"],
    });
  });
});

runLifecycleContractSuite("fake database", () => makeDatabase().db);
