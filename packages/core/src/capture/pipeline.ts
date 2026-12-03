import { allStoryIds } from "./capture-targets.ts";
import { finalizeBuild } from "./finalize-build.ts";
import { persistInherited } from "./persist-inherited.ts";
import { persistRendered } from "./persist-rendered.ts";
import type { CaptureContext } from "./pipeline-context.ts";

export { freshBrowsersOf } from "./baseline-resolution.ts";
export { finalizeBuild } from "./finalize-build.ts";
export { diffStatus } from "./persist-diff.ts";
export { persistInherited } from "./persist-inherited.ts";
export { persistRendered, type PersistedSets } from "./persist-rendered.ts";
export {
  PERSIST_CONCURRENCY,
  type CaptureContext,
  type PipelineTables,
} from "./pipeline-context.ts";

/**
 * Persist a completed capture run: write screenshots, diff against the branch
 * baseline, create snapshots, and finalize the build.
 *
 * Rendering is performed by a pure `CaptureRunner`; this function owns only
 * storage writes and record keeping, so it can run against any renderer.
 *
 * @param ctx - Capture context.
 * @param renderFailedStoryIds - Story ids that the renderer could not capture
 * (blocking failures). They force the build to `failed`.
 * @param flakyFailedStoryIds - Story ids that failed but are marked flaky
 * (non-blocking). They are logged as warnings and do not block the build.
 * @param beforeFinalize - Runs after every snapshot row exists and before the build is finalized
 * (the stability pass), so what it records is there when the build is announced.
 */
export async function persistCapture(
  input: CaptureContext,
  renderFailedStoryIds: ReadonlySet<string> = new Set(),
  flakyFailedStoryIds: ReadonlySet<string> = new Set(),
  a11yFailedStoryIds: ReadonlySet<string> = new Set(),
  beforeFinalize?: () => Promise<void>,
): Promise<void> {
  const sets = await persistRendered(
    input,
    renderFailedStoryIds,
    flakyFailedStoryIds,
    a11yFailedStoryIds,
  );
  for (const id of await persistInherited(input)) {
    sets.failed.add(id);
  }
  await beforeFinalize?.();
  await finalizeBuild(input, allStoryIds(input), sets.failed, sets.flaky, sets.a11y);
}
