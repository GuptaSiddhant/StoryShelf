import type { CaptureRunner } from "@storyshelf/core/adapter/capture-runner";
import type { ChildProcessHandle } from "@storyshelf/core/capture";
import { createShelfLogger } from "@storyshelf/core/logger";
import { fakeImageEngine } from "@storyshelf/core/test-helpers";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  childEnvOf,
  createForkedHandler,
  shouldForkCapture,
  withOutbound,
} from "./capture-process.ts";

const logger = createShelfLogger({ level: "silent" });

function runner() {
  return {
    metadata: { name: "mock", version: "0.0.0", kind: "mock", category: "capture-runner" as const },
    images: fakeImageEngine(),
    render: vi.fn(async () => ({ captures: [], failures: [] })),
    cancel: vi.fn(async () => {}),
  } as unknown as CaptureRunner;
}

/** A child handle that records what the parent sends it. */
function handle(): { child: ChildProcessHandle; sent: unknown[] } {
  const sent: unknown[] = [];
  const child = {
    send: (message: unknown) => {
      sent.push(message);
    },
    onMessage: () => {},
    onExit: () => {},
    kill: () => {},
  } as unknown as ChildProcessHandle;
  return { child, sent };
}

describe("withOutbound", () => {
  it("sends the operator's outbound policy to a new child before anything else", () => {
    const { child, sent } = handle();
    expect(withOutbound(child, { allowHosts: ["assets.internal"], allowHttp: true })).toBe(child);
    expect(sent).toEqual([
      { type: "outbound", policy: { allowHosts: ["assets.internal"], allowHttp: true } },
    ]);
  });

  it("sends the strict default when no policy is configured", () => {
    const { child, sent } = handle();
    withOutbound(child);
    expect(sent).toEqual([{ type: "outbound", policy: { allowHosts: [], allowHttp: false } }]);
  });
});

describe("childEnvOf", () => {
  it("hands the image engine, diff threads and retries to the child, with the shard size", () => {
    expect(childEnvOf({ retries: 3, shardSize: 40, imageEngine: "sharp", diffThreads: 2 })).toEqual(
      {
        SHELF_CAPTURE_RETRIES: "3",
        SHELF_CAPTURE_SHARD_SIZE: "40",
        SHELF_IMAGE_ENGINE: "sharp",
        SHELF_DIFF_WORKERS: "2",
      },
    );
  });

  it("hands down the operator's veto of story switching (ADR 0052)", () => {
    expect(childEnvOf({ retries: 1, switchStoriesVetoed: true })).toEqual({
      SHELF_CAPTURE_RETRIES: "1",
      SHELF_SWITCH_STORIES_VETO: "1",
    });
    expect(childEnvOf({ retries: 1, switchStoriesVetoed: false })).toEqual({
      SHELF_CAPTURE_RETRIES: "1",
    });
  });

  it("always hands down the retries, and nothing for options that were not given", () => {
    expect(childEnvOf({ retries: 0 })).toEqual({ SHELF_CAPTURE_RETRIES: "0" });
  });

  it("keeps a diff thread count of 0 (main-thread diffs)", () => {
    expect(childEnvOf({ retries: 2, diffThreads: 0 })).toEqual({
      SHELF_CAPTURE_RETRIES: "2",
      SHELF_DIFF_WORKERS: "0",
    });
  });
});

describe("shouldForkCapture", () => {
  it("never forks without a workerEntry", () => {
    expect(shouldForkCapture(undefined, logger)).toBe(false);
    expect(shouldForkCapture({ runner: runner() }, logger)).toBe(false);
  });

  it("never forks in in-process mode", () => {
    expect(
      shouldForkCapture({ runner: runner(), workerEntry: "/w.ts", mode: "in-process" }, logger),
    ).toBe(false);
  });

  it("forks when forced", () => {
    expect(
      shouldForkCapture({ runner: runner(), workerEntry: "/w.ts", mode: "fork" }, logger),
    ).toBe(true);
  });

  it("decides from the host in auto mode and logs why it stayed in-process", () => {
    const info = vi.fn();
    const spy = { ...logger, info } as never;
    const forked = shouldForkCapture({ runner: runner(), workerEntry: "/w.ts" }, spy);
    // On a roomy dev/CI host this forks; on a small one it must say why it did not.
    if (!forked) {
      expect(info).toHaveBeenCalledWith(
        expect.objectContaining({ reason: expect.any(String) }),
        expect.any(String),
      );
    }
    expect(typeof forked).toBe("boolean");
  });
});

describe("createForkedHandler", () => {
  const ECHO_CHILD = fileURLToPath(
    new URL("../../core/src/test-helpers/ipc-echo-child.ts", import.meta.url),
  );
  const context = { logger: {} as never, touch: () => {}, signal: new AbortController().signal };

  it("pushes jobs to a real child, and closes it", async () => {
    const handler = createForkedHandler({
      workerEntry: ECHO_CHILD,
      retries: 2,
      fallback: { run: async () => {} },
      onCrashed: async () => {},
      logger,
    });
    try {
      await handler.run({ buildId: "ok-1", receipt: "ok-1:1" }, context);
      expect(handler.tripped).toBe(false);
    } finally {
      await handler.close();
    }
  }, 30_000);

  it("writes the failure itself when the child kills the last attempt", async () => {
    const onCrashed = vi.fn(async () => {});
    const handler = createForkedHandler({
      workerEntry: ECHO_CHILD,
      retries: 0,
      fallback: { run: async () => {} },
      onCrashed,
      logger,
    });
    try {
      await expect(
        handler.run(
          { buildId: "crash-1", receipt: "crash-1:1", attempt: 1, maxAttempts: 1 },
          context,
        ),
      ).rejects.toThrow(/exited/u);
      expect(onCrashed).toHaveBeenCalledWith(
        expect.objectContaining({ buildId: "crash-1" }),
        expect.stringContaining("exited"),
      );
    } finally {
      await handler.close();
    }
  }, 30_000);
});
