/** Screenshot pipeline for a single story + viewport. */

import type { StoryEntry, Viewport } from "@storyshelf/core/adapter/capture-runner";
import {
  cleanIgnoreSelectors,
  getScreenshotPlan,
  ignoreStylesheet,
} from "@storyshelf/core/adapter/capture-runner";
import type { Page } from "playwright-core";
import { checkA11y } from "./a11y/a11y.ts";
import { capturePhase, TransientCaptureError } from "./capture-retry.ts";
import { acquirePage, type PageLease } from "./pages.ts";
import { runPlay } from "./play.ts";
import { inStep } from "./render-step.ts";
import { runtimeParametersForStory } from "./runtime-params.ts";
import { awaitPaint, settleTimeoutOf, waitForSettled, type SettleReport } from "./settle.ts";
import { MASK_MARKER } from "./switch-page.ts";
import type { CaptureContext, RuntimeParamsPage } from "./types.ts";

/** One capture's screenshot, its accessibility lines and the story with its parameters. */
export interface CaptureResult {
  screenshot: Buffer;
  a11yViolations: string[];
  story: StoryEntry;
}

/**
 * Why a page may not go on to another story by switching (ADR 0052, decision 4): the story failed
 * or fell back to the fixed wait, ran a play function, asked for isolation, or had its animations
 * or videos paused by the runner.
 */
export type SessionEnd = "failed" | "play" | "isolate" | "paused";

/** A capture plus whether the page it was taken on is still fit to switch from. */
export interface CaptureOutcome extends CaptureResult {
  /** Set when the page must be reloaded before another story renders on it. */
  ends?: SessionEnd | undefined;
}

/** Capture a screenshot for one story/viewport, returning buffer + a11y violations. */
export async function captureScreenshot(
  ctx: CaptureContext,
  inputStory: StoryEntry,
  viewport: Viewport,
  fresh = false,
): Promise<CaptureResult> {
  const lease = await inStep(
    "page",
    async () =>
      await acquirePage(
        fresh ? { browser: ctx.browser, guardRequests: ctx.guardRequests } : ctx,
        viewport,
      ),
  );
  return await captureLeased(ctx, inputStory, viewport, lease);
}

async function captureLeased(
  ctx: CaptureContext,
  inputStory: StoryEntry,
  viewport: Viewport,
  lease: PageLease,
): Promise<CaptureResult> {
  let reusable = false;
  const crash = watchCrash(lease.page);
  if (ctx.navigationTimeoutMs) lease.page.setDefaultTimeout(ctx.navigationTimeoutMs);
  try {
    const { screenshot, a11yViolations, story } = await runCapture(
      lease.page,
      ctx,
      inputStory,
      viewport,
    );
    reusable = true;
    return { screenshot, a11yViolations, story };
  } catch (error) {
    throw crash.classify(error);
  } finally {
    crash.dispose();
    await lease.release(reusable);
  }
}

/** A page's crash, turned into a transient error the remote retry understands. */
export function watchCrash(page: Page): { classify(error: unknown): unknown; dispose(): void } {
  let crashed = false;
  const onCrash = (): void => {
    crashed = true;
  };
  page.on("crash", onCrash);
  return {
    classify: (error) => (crashed ? new TransientCaptureError("crash", error) : error),
    dispose: () => {
      page.off("crash", onCrash);
    },
  };
}

/**
 * Load the story on `page` and capture it: the fresh-load path, unchanged by switching. The
 * outcome says whether the page may be switched from afterwards.
 */
export async function runCapture(
  page: Page,
  ctx: CaptureContext,
  inputStory: StoryEntry,
  viewport: Viewport,
): Promise<CaptureOutcome> {
  const story = await inStep(
    "navigate",
    async () => await navigateAndEnrich(ctx, page, inputStory, viewport),
  );
  const report = await inStep("ready", async () => await waitUntilReady(ctx, page, story));
  return await finishCapture(ctx, page, story, viewport, report);
}

/**
 * Everything after the story is ready: the play function, axe, fonts and videos, the ignore
 * regions, sizing and the screenshot. Shared by a fresh load and a switch, so the two take the
 * picture the same way.
 */
export async function finishCapture(
  ctx: CaptureContext,
  page: Page,
  story: StoryEntry,
  viewport: Viewport,
  report: SettleReport | undefined,
): Promise<CaptureOutcome> {
  if (ctx.executePlay)
    await inStep("play", async () => {
      await runPlay(page, story.id, ctx.playTimeoutMs ?? 10_000);
    });
  const a11yViolations = await inStep("a11y", async () => await getA11y(ctx, page, story));
  const videos = await inStep("settle", async () => await settlePage(page, story));
  await inStep("mask", async () => {
    await maskIgnoredRegions(ctx, page, story);
  });
  const plan = await inStep("plan", async () => await resolvePlan(page, viewport, story));
  const screenshot = await inStep("screenshot", async () => {
    if (plan.viewport.width !== viewport.width || plan.viewport.height !== viewport.height)
      await page.setViewportSize(plan.viewport);
    return await burstShots(page, plan, story);
  });
  return { screenshot, a11yViolations, story, ends: sessionEndOf(story, report, videos) };
}

/** True when the page did not settle, or Storybook reported a render, play or unhandled error. */
function settleFailed(report: SettleReport | undefined): boolean {
  const problem = report?.renderError ?? report?.playError ?? report?.unhandled?.[0];
  return report?.settled !== true || problem !== undefined;
}

/** Why the page may not be switched from after this capture, if anything says so. */
export function sessionEndOf(
  story: StoryEntry,
  report: SettleReport | undefined,
  videosPaused: number,
): SessionEnd | undefined {
  if (settleFailed(report)) return "failed";
  if (story.tags?.includes("play-fn") === true) return "play";
  if (story.parameters?.isolate === true) return "isolate";
  if (story.parameters?.pauseAnimationAtEnd === true || videosPaused > 0) return "paused";
  return undefined;
}

async function navigateAndEnrich(
  ctx: CaptureContext,
  page: Page,
  story: StoryEntry,
  viewport: Viewport,
): Promise<StoryEntry> {
  await capturePhase(
    "navigation",
    async () =>
      await page.goto(ctx.adapter.buildUrl(ctx.baseUrl, story.id, viewport.globals), {
        waitUntil: "load",
      }),
  );
  await ctx.adapter.waitForReady?.(page);
  if (story.parameters) return story;
  const rpPage = page as unknown as RuntimeParamsPage;
  const params = await runtimeParametersForStory(ctx.runtimeParams, rpPage, story.id);
  return params ? { ...story, parameters: params } : story;
}
/**
 * Wait until the story is ready to be photographed: the selector exists, then Storybook says the
 * render (and its play function) finished, then an explicit `parameters.delay` runs on top. A page
 * that never signals (no channel, or no event before the timeout) gets today's fixed wait instead:
 * `delay ?? 500` ms.
 */
async function waitUntilReady(
  ctx: CaptureContext,
  page: Page,
  story: StoryEntry,
): Promise<SettleReport | undefined> {
  if (!ctx.adapter.screenshotSelector) return undefined;
  await page.waitForSelector(ctx.adapter.screenshotSelector, { state: "attached" });
  const report = await waitForSettled(page, settleTimeoutOf(ctx));
  if (report.settled) {
    await awaitPaint(page);
    if (story.parameters?.delay !== undefined) await page.waitForTimeout(story.parameters.delay);
  } else {
    await page.waitForTimeout(story.parameters?.delay ?? 500);
  }
  logSettle(ctx, story, report);
  await pauseAtEnd(page, story);
  return report;
}

/** `pauseAnimationAtEnd`: freeze every animation where it is, for the screenshot. */
async function pauseAtEnd(page: Page, story: StoryEntry): Promise<void> {
  if (story.parameters?.pauseAnimationAtEnd) {
    await page.evaluate(() => {
      const doc = globalThis.document as unknown as {
        getAnimations: () => { pause: () => void }[];
      };
      for (const anim of doc.getAnimations()) anim.pause();
    });
  }
}

/** One line per story that did not render cleanly: where it stopped, and what Storybook said. */
export function logSettle(ctx: CaptureContext, story: StoryEntry, report: SettleReport): void {
  const problem = report.renderError ?? report.playError ?? report.unhandled?.[0];
  if (report.settled && problem === undefined) return;
  const detail = { storyId: story.id, phase: report.phase, waitedMs: report.elapsedMs, problem };
  if (!report.settled && report.hooked) {
    ctx.logger?.warn(detail, "story did not signal that it finished rendering; used a fixed wait");
  } else if (problem !== undefined) {
    ctx.logger?.warn(detail, "story reported an error while rendering");
  }
}
async function getA11y(ctx: CaptureContext, page: Page, story: StoryEntry): Promise<string[]> {
  // checkA11y reports its own failures as an annotation, so it never throws.
  return ctx.runA11y ? await checkA11y(page, ctx.logger, story.id) : [];
}
/** Fonts (when asked) and videos; resolves to how many videos the runner paused. */
async function settlePage(page: Page, story: StoryEntry): Promise<number> {
  const burst = story.parameters?.burst ?? 1;
  const waitFonts = story.parameters?.waitForFonts ?? burst > 1;
  if (waitFonts) {
    try {
      await page.evaluate(async () => {
        await (globalThis as unknown as { document: { fonts: { ready: Promise<void> } } }).document
          .fonts.ready;
      });
    } catch {
      // best-effort
    }
  }
  try {
    const paused: unknown = await page.evaluate(() => {
      const videos = (globalThis as unknown as { document: Document }).document.querySelectorAll(
        "video",
      );
      for (const vid of videos)
        // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- narrow to HTMLVideoElement
        (vid as unknown as HTMLVideoElement).pause();
      return videos.length;
    });
    return typeof paused === "number" ? paused : 0;
  } catch {
    // best-effort
    return 0;
  }
}
/**
 * Hide the story's ignore regions (`ignoreSelectors` plus the attribute markers) so a changing
 * timestamp or avatar cannot cause a diff. A selector the browser rejects is skipped with a
 * warning on the snapshot log; it never fails the build.
 */
async function maskIgnoredRegions(
  ctx: CaptureContext,
  page: Page,
  story: StoryEntry,
): Promise<void> {
  const { selectors: declared, skipped } = cleanIgnoreSelectors(story.parameters?.ignoreSelectors);
  try {
    const refused = await page.evaluate((list: string[]) => {
      const doc = (globalThis as unknown as { document: { querySelector(s: string): unknown } })
        .document;
      return list.filter((selector) => {
        try {
          doc.querySelector(selector);
          return false;
        } catch {
          return true;
        }
      });
    }, declared);
    const rejected = [...skipped, ...refused];
    if (rejected.length > 0)
      ctx.logger?.warn(
        { storyId: story.id, selectors: rejected },
        "skipped invalid ignore selectors",
      );
    // The marker lets a switch remove the style before the next story renders.
    await page.addStyleTag({
      content: `${MASK_MARKER}\n${ignoreStylesheet(declared.filter((selector) => !rejected.includes(selector)))}`,
    });
  } catch (err) {
    ctx.logger?.warn({ storyId: story.id, err }, "could not mask ignore regions");
  }
}
async function resolvePlan(
  page: Page,
  viewport: Viewport,
  story: StoryEntry,
): Promise<ReturnType<typeof getScreenshotPlan>> {
  const box = await page
    .locator("#storybook-root")
    .boundingBox()
    .catch(() => null);
  return getScreenshotPlan(viewport, box, {
    autoCrop: story.parameters?.autoCrop,
    whitespaceThreshold: story.parameters?.autoCropThreshold,
    fullPageOnOverflow: story.parameters?.fullPageOnOverflow,
    minWidth: story.parameters?.minWidth,
    minHeight: story.parameters?.minHeight,
    maxWidth: story.parameters?.maxWidth,
    maxHeight: story.parameters?.maxHeight,
  });
}
async function burstShots(
  page: Page,
  plan: ReturnType<typeof getScreenshotPlan>,
  story: StoryEntry,
): Promise<Buffer> {
  const count = Math.max(1, Math.min(5, story.parameters?.burst ?? 1));
  const shots: Buffer[] = [];
  for (let i = 0; i < count; i += 1) {
    if (i > 0) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- sequential burst
      await page.waitForTimeout(100);
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential burst
    shots.push(await shotOne(page, plan, story));
  }
  const preferred = shots[Math.floor(shots.length / 2)] ?? shots[0];
  if (preferred) return preferred;
  const fallback: unknown = await capturePhase(
    "screenshot",
    async () =>
      await page.screenshot({
        animations: story.parameters?.pauseAnimationAtEnd ? "allow" : "disabled",
        ...(plan.fullPage ? { fullPage: true } : {}),
        ...(plan.clip ? { clip: plan.clip } : {}),
      }),
  );
  // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- Buffer narrowing
  return fallback as unknown as Buffer;
}
async function shotOne(
  page: Page,
  plan: ReturnType<typeof getScreenshotPlan>,
  story: StoryEntry,
): Promise<Buffer> {
  const shot: unknown = await capturePhase(
    "screenshot",
    async () =>
      await page.screenshot({
        animations: story.parameters?.pauseAnimationAtEnd ? "allow" : "disabled",
        ...(plan.fullPage ? { fullPage: true } : {}),
        ...(plan.clip ? { clip: plan.clip } : {}),
      }),
  );
  // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- Buffer narrowing
  return shot as unknown as Buffer;
}
