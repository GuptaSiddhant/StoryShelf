/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
import { DEFAULT_BROWSER, type RenderedSnapshot } from "../adapters/capture-runner.ts";
import { BaselineModel } from "../models/baseline.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import type { Baseline } from "../schema/baseline.ts";
import { browserOf, primaryBrowser, runBrowsers } from "./capture-targets.ts";
import type { CaptureContext } from "./pipeline-context.ts";

/** Secondary engines with no baseline yet (their first snapshots bootstrap from the primary). */
export async function freshBrowsersOf(ctx: CaptureContext): Promise<Set<string>> {
  const primary = primaryBrowser(ctx);
  const baselines = new BaselineModel(ctx.db, ctx.tables, ctx.storage, ctx.secret);
  const secondary = runBrowsers(ctx).filter((browser) => browser !== primary);
  const checks = await Promise.all(
    secondary.map(async (browser) => ({
      browser,
      fresh: !(await baselines.hasAny(ctx.project.id, browser)),
    })),
  );
  return new Set(checks.filter((check) => check.fresh).map((check) => check.browser));
}

/** Mark secondary engines with no baseline yet: their first snapshots bootstrap. */
export async function withFreshBrowsers(ctx: CaptureContext): Promise<CaptureContext> {
  return ctx.freshBrowsers ? ctx : { ...ctx, freshBrowsers: await freshBrowsersOf(ctx) };
}

/** Load the pass's baselines in one query, so each snapshot compares from memory. */
export async function withBaselineMap(ctx: CaptureContext): Promise<CaptureContext> {
  if (ctx.baselineMap) return ctx;
  const baselines = new BaselineModel(ctx.db, ctx.tables, ctx.storage, ctx.secret);
  const baselineMap = await baselines.loadFor(
    ctx.project.id,
    ctx.build.gitBranch,
    ctx.project.gitDefaultBranch,
    runBrowsers(ctx),
  );
  return { ...ctx, baselineMap };
}

/** The baseline a capture compares against: from the pass's map when loaded, else resolved now. */
export async function resolveBaseline(
  ctx: CaptureContext,
  storyId: string,
  viewport: string,
  browser: string,
): Promise<Baseline | null> {
  if (ctx.baselineMap) return ctx.baselineMap.get(storyId, viewport, browser);
  const baselines = new BaselineModel(ctx.db, ctx.tables, ctx.storage, ctx.secret);
  return await baselines.resolve(
    ctx.project.id,
    storyId,
    viewport,
    ctx.build.gitBranch,
    ctx.project.gitDefaultBranch,
    browser,
  );
}

/**
 * A newly enabled engine accepts a story/mode's first snapshot when the
 * primary engine's snapshot of it is clean (Chromatic's "auto-accepted where
 * the primary browser was accepted"); anything else goes to review as `new`.
 */
export async function bootstrapAccepts(
  ctx: CaptureContext,
  capture: RenderedSnapshot,
): Promise<boolean> {
  const browser = browserOf(capture);
  if (!ctx.freshBrowsers?.has(browser)) return false;
  const primary = primaryBrowser(ctx);
  const siblings = await new SnapshotModel(ctx.db, ctx.tables).listByBuild(ctx.build.id);
  return siblings.some(
    (snapshot) =>
      snapshot.storyId === capture.story.id &&
      snapshot.viewportName === capture.viewportName &&
      (snapshot.browser ?? DEFAULT_BROWSER) === primary &&
      (snapshot.status === "approved" || snapshot.status === "unchanged"),
  );
}
