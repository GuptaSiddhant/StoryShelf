/** Render one engine's pass with a budget; shared by the orchestrator's browser loop. */
import type { Logger } from "pino";
import type {
  CaptureTarget,
  CaptureRunner,
  RenderResult,
  RenderedSnapshot,
  SwitchStoriesRequest,
} from "../adapters/capture-runner.ts";
import { redactSecrets } from "../utils/redact.ts";
import { PER_CAPTURE_BUDGET_MS } from "../utils/storybook-token.ts";

/** Default budget for one render call before the orchestrator cancels it. */
export const RENDER_TIMEOUT_MS = 15 * 60_000;

/**
 * Budget for one render call: an explicit setting wins; otherwise the default
 * floor, raised to a per-capture allowance for large matrices. Bounded page
 * concurrency on small hosts makes big builds legitimately take longer than 15 minutes.
 */
export function renderBudgetMs(captureCount: number, explicitMs?: number): number {
  return explicitMs ?? Math.max(RENDER_TIMEOUT_MS, captureCount * PER_CAPTURE_BUDGET_MS);
}

/** Failure error text cap (persisted rows and logs stay bounded). */
const FAILURE_ERROR_MAX = 500;

/** Render input assembled by the orchestrator for one build. */
export interface RenderRequest {
  buildId: string;
  /** This render's cancel handle within the build (see `CaptureRunner.render`). */
  runId?: string | undefined;
  /** The shard's 1-based position in the build's plan (see `CaptureRunner.render`). */
  shardIndex?: number | undefined;
  storybookDir: string;
  stories: Parameters<CaptureRunner["render"]>[0]["stories"];
  viewports: Parameters<CaptureRunner["render"]>[0]["viewports"];
  logger: Logger | undefined;
  executePlay: boolean;
  playTimeoutMs: number;
  runA11y: boolean;
  target: CaptureTarget;
  /** The signed URL a `reach: "url"` target opens (never logged); absent for every other target. */
  storybookUrl?: string | undefined;
  onCapture?: (capture: RenderedSnapshot) => Promise<void>;
  /** The stories the runner may switch to inside a loaded page (ADR 0052); absent, none. */
  switchStories?: SwitchStoriesRequest | undefined;
}

/** Cap failure error text so one chatty runner cannot flood rows and logs. */
function capFailures(result: RenderResult): RenderResult {
  return {
    ...result,
    captures: result.captures,
    failures: result.failures.map((failure) => ({
      ...failure,
      // A runner's error can quote the URL it failed to open, which carries a signed token.
      error: redactSecrets(failure.error).slice(0, FAILURE_ERROR_MAX),
    })),
  };
}

/** Render with a timeout; cancels the runner when the budget expires. */
export async function renderWithTimeout(
  runner: CaptureRunner,
  request: RenderRequest,
  timeoutMs: number,
): Promise<RenderResult> {
  // Captures run on Node only (a serverless host is hosting only), where timers have `unref`.
  const expired = new Error(`Render timed out after ${timeoutMs}ms`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(expired);
    }, timeoutMs);
    timer.unref();
  });
  try {
    return capFailures(await Promise.race([runner.render(request), timeout]));
  } catch (error) {
    if (error === expired) {
      // Only this render: a sibling shard of the same build may be rendering in this process.
      await runner.cancel(request.buildId, request.runId).catch(() => {});
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
