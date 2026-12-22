import { DIFF_WORKERS_ENV, IMAGE_ENGINE_ENV } from "@storyshelf/core/adapter/capture-runner";
/** Chooses between in-process and forked capture, and builds the forked handler. */
import {
  canForkCaptureChild,
  CAPTURE_RETRIES_ENV,
  CAPTURE_SHARD_SIZE_ENV,
  CAPTURE_SWITCH_STORIES_VETO_ENV,
  createForkedCaptureHandler,
  decideCaptureProcess,
  forkCaptureChild,
  type ForkDecision,
  type ChildProcessHandle,
  type ForkedCaptureHandler,
} from "@storyshelf/core/capture";
import type { ShelfTestingOptions } from "@storyshelf/core/config";
import type { KindHandler, ConsumerJob } from "@storyshelf/core/jobs";
import type { Logger } from "@storyshelf/core/logger";
import { detectResources, type OutboundPolicy } from "@storyshelf/core/utils";

/**
 * Whether to fork a capture child. `mode: "fork"` forces it (and fails if it cannot); `auto` forks
 * when a `workerEntry` is set and the host can afford a second process.
 *
 * @throws When `mode` is `"fork"` but the runtime cannot fork.
 */
export function shouldForkCapture(
  testing: ShelfTestingOptions | undefined,
  logger: Logger,
): boolean {
  if (!testing?.workerEntry || testing.mode === "in-process") {
    return false;
  }
  if (testing.mode === "fork") {
    return requireFork();
  }
  const decision = decideForHost();
  if (decision.mode === "in-process") {
    logger.info({ reason: decision.reason }, "capture workerEntry set; capturing in-process");
  }
  return decision.mode === "fork";
}

function requireFork(): true {
  if (!canForkCaptureChild()) {
    throw new Error('testing.mode "fork" is set but child processes are unavailable here');
  }
  return true;
}

function decideForHost(): ForkDecision {
  const { cpus, memoryBytes } = detectResources();
  return decideCaptureProcess({ cpus, memoryBytes, canFork: canForkCaptureChild() });
}

/** Dependencies for {@link createForkedHandler}. */
export interface ForkedHandlerDeps {
  workerEntry: string;
  /** Captures per shard for big builds, handed to the child (`testing.shardSize`). */
  shardSize?: number;
  /** `testing.images.engine`, handed to the child so it diffs with the same codec. */
  imageEngine?: string;
  /** `testing.compare.threads`, handed to the child's diff pool. */
  diffThreads?: number;
  /** `testing.retries`, handed to the child, which stamps it on the shard jobs it queues. */
  retries: number;
  /** `testing.switchStories: false`, handed to the child so the operator's veto holds there too. */
  switchStoriesVetoed?: boolean;
  /** `config.outbound`, sent to each child before its first job so its outbound guard matches. */
  outbound?: OutboundPolicy | undefined;
  /** Takes over if forking stops being viable. */
  fallback: KindHandler;
  /** A job the child kept killing on its last attempt: write its failure. */
  onCrashed: (job: ConsumerJob, error: string) => Promise<void>;
  logger: Logger;
}

/** Settings the parent hands to a forked child through its environment. */
export function childEnvOf(
  deps: Pick<
    ForkedHandlerDeps,
    "shardSize" | "imageEngine" | "diffThreads" | "retries" | "switchStoriesVetoed"
  >,
): Record<string, string> {
  const env: Record<string, string> = { [CAPTURE_RETRIES_ENV]: String(deps.retries) };
  if (deps.shardSize !== undefined) {
    env[CAPTURE_SHARD_SIZE_ENV] = String(deps.shardSize);
  }
  if (deps.imageEngine !== undefined) {
    env[IMAGE_ENGINE_ENV] = deps.imageEngine;
  }
  if (deps.diffThreads !== undefined) {
    env[DIFF_WORKERS_ENV] = String(deps.diffThreads);
  }
  if (deps.switchStoriesVetoed === true) {
    env[CAPTURE_SWITCH_STORIES_VETO_ENV] = "1";
  }
  return env;
}

/** The `capture` handler that runs jobs in a forked child, with the in-process handler as its fallback. */
export function createForkedHandler(deps: ForkedHandlerDeps): ForkedCaptureHandler {
  const env = childEnvOf(deps);
  return createForkedCaptureHandler({
    spawn: () => withOutbound(forkCaptureChild({ entry: deps.workerEntry, env }), deps.outbound),
    fallback: deps.fallback,
    maxRetries: deps.retries,
    onCrashed: deps.onCrashed,
    logger: deps.logger,
  });
}

/**
 * Send the operator's outbound policy to a new child before anything else, so the child's outbound
 * guard (its capture browser's egress proxy included) applies the same allow-list as this process.
 * IPC keeps the order, so the policy is in place before the first job arrives.
 */
export function withOutbound(
  child: ChildProcessHandle,
  policy?: OutboundPolicy,
): ChildProcessHandle {
  child.send({
    type: "outbound",
    policy: { allowHosts: [...(policy?.allowHosts ?? [])], allowHttp: policy?.allowHttp === true },
  });
  return child;
}
