/** When activation exposes the capability, pauses it, or fails the boot. */
import { BaselineSourceIntegrityError } from "@storyshelf/core/adapter/database";
import { describe, expect, it, vi } from "vitest";
import {
  prepareAndExpose,
  resetActivation,
  type RetentionActivation,
} from "./retention-activation.ts";
import { recordingDialect } from "./test-fixtures/recording-dialect.ts";

function failing(error: Error) {
  const { dialect } = recordingDialect();
  return {
    ...dialect,
    transaction: async () => {
      await Promise.resolve();
      throw error;
    },
  };
}

describe("prepareAndExpose", () => {
  it("exposes the capability once the baselines are prepared, and says so", async () => {
    const state: RetentionActivation = {};
    const log = { info: vi.fn(), error: vi.fn() };
    await prepareAndExpose(recordingDialect().dialect, state, log as never);
    expect(state.lifecycle).toBeDefined();
    expect(state.pause).toBeUndefined();
    expect(log.info).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ protected: 0, unknown: 0, unavailable: 0 }),
      expect.any(String),
    );
  });

  it("pauses on a source it must not touch, and keeps the capability off", async () => {
    const state: RetentionActivation = {};
    const log = { info: vi.fn(), error: vi.fn() };
    const error = new BaselineSourceIntegrityError("base", "one", "tombstoned");
    await prepareAndExpose(failing(error), state, log as never);
    expect(state.lifecycle).toBeUndefined();
    expect(state.pause).toEqual({ baselineId: "base", buildId: "one", problem: "tombstoned" });
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it("fails the boot on anything else instead of guessing", async () => {
    const state: RetentionActivation = {};
    const activating = prepareAndExpose(failing(new Error("gone")), state);
    await expect(activating).rejects.toThrow("gone");
    expect(state).toEqual({});
  });
});

it("forgets an earlier decision, but not the logger", () => {
  const logger = {} as never;
  const state: RetentionActivation = {
    pause: { baselineId: "b", buildId: "o", problem: "tombstoned" },
    logger,
  };
  resetActivation(state);
  expect(state).toEqual({ logger });
});
