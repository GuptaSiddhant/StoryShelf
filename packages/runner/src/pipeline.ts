/** Render orchestration: static server, browser, and per-story captures. */

import {
  TargetLaunchError,
  engineOf,
  type CaptureEnvironment,
  type CaptureTarget,
  type RenderResult,
  type RenderedSnapshot,
  type StoryEntry,
  type StorySourceAdapter,
  type Viewport,
} from "@storyshelf/core/adapter/capture-runner";
import {
  StorybookAdapter,
  planSwitchSessions,
  resolveStoryViewports,
  type SessionJob,
} from "@storyshelf/core/adapter/capture-runner";
import type { StoryParameters } from "@storyshelf/core/adapter/capture-runner";
import {
  DEFAULT_RECYCLE_BROWSER_EVERY,
  chunk,
  describeSizing,
  detectCaptureEnvironment,
  errorText,
  recommendedPageConcurrency,
  storybookBase,
} from "@storyshelf/core/utils";
import type { Browser } from "playwright-core";
import { finishing, outcomeOf, safeCloseBrowser, safeCloseServer } from "./browser.ts";
import { TransientCaptureError } from "./capture-retry.ts";
import { isTimeoutError } from "./concurrency/adaptive-concurrency.ts";
import { createPageLimiter } from "./concurrency/page-limiter.ts";
import { deliverCapture, pushRenderFailure } from "./deliver.ts";
import { startEgressProxy, type ContextProxy } from "./egress-proxy.ts";
import { PagePool, proxyOption } from "./pages.ts";
import { measureRemote } from "./remote-environment.ts";
import { RemoteBrowserLostError, browserLost } from "./remote-loss.ts";
import type { RemoteTarget } from "./remote/remote-browser.ts";
import { logRemoteSizing } from "./remote/remote-sizing.ts";
import { sessionGateFor, type SessionGate } from "./remote/session-gate.ts";
import { createRuntimeParamsState, extractAllParameters } from "./runtime-params.ts";
import { captureScreenshot } from "./screenshot.ts";
import { runSession, type SwitchStats } from "./sessions.ts";
import { createStaticServer } from "./static-server.ts";
import type {
  ActiveRun,
  CaptureContext,
  ExtractInput,
  PlaywrightRenderInput,
  RunInput,
  RuntimeParamsPage,
  LaunchContext,
  TargetDriver,
} from "./types.ts";

/** Where the browser finds the Storybook: the loopback server, or the URL core handed over. */
interface Serving {
  url: string;
  /** The egress proxy of a local browser (`egress-proxy.ts`); absent for a remote one. */
  proxy?: ContextProxy | undefined;
  close(): Promise<void>;
}

/** Render all story/viewport combinations for a build. */
export async function renderAll(
  rawInput: RunInput,
  active: ActiveRun,
  driver: TargetDriver,
  defaultTarget: CaptureTarget,
): Promise<RenderResult> {
  const { input, name, remote } = planRun(rawInput, driver, defaultTarget);
  assertReachable(name, remote, input.storybookUrl);
  // Launch first: a target that will not start must fail before a static server is bound.
  const launch = async (): Promise<Browser> =>
    await driver.launch(name, input.logger, launchContextOf(input, "render", active.abort?.signal));
  const browser = await launch();
  const server = await serve(input, browser, remote === undefined);
  logHostSizing(input, name, remote);
  const measured = remote
    ? await measureRemote(browser, remote.remote, {
        logger: input.logger,
        signal: active.abort?.signal,
      }).catch(async (error: unknown) => {
        // A cancel that interrupted the probe releases the lease as cancelled, not failed.
        await Promise.all([
          safeCloseBrowser(browser, outcomeOf(active, true), error),
          safeCloseServer(server),
        ]);
        throw error;
      })
    : undefined;
  const result = await runWithBrowser(
    { ...input, retryRemoteCapture: remote !== undefined, contextProxy: server.proxy },
    active,
    browser,
    server,
    launch,
  );
  // Echo the target so persisted rows are attributable without the request.
  for (const row of [...result.captures, ...result.failures]) row.browser = name;
  return { ...result, environment: measured ?? (await localEnvironment(browser)) };
}

/** What a remote service's `acquire` is told about the run a browser is for. */
export function launchContextOf(
  input: { buildId: string; runId?: string | undefined; shardIndex?: number | undefined },
  purpose: LaunchContext["purpose"],
  signal?: AbortSignal,
): LaunchContext {
  return {
    buildId: input.buildId,
    runId: input.runId ?? input.buildId,
    shardIndex: input.shardIndex,
    purpose,
    signal,
  };
}

/** The input with its target resolved, and the session gate when the target is remote. */
export function planRun<
  T extends {
    target?: CaptureTarget | undefined;
    concurrency?: number | undefined;
    logger?: PlaywrightRenderInput["logger"];
  },
>(
  rawInput: T,
  driver: TargetDriver,
  defaultTarget: CaptureTarget,
): {
  input: T & {
    target: CaptureTarget;
    gate?: SessionGate | undefined;
    maxPagesPerConnection?: number | undefined;
  };
  name: CaptureTarget;
  remote: RemoteTarget | undefined;
} {
  const name = rawInput.target ?? defaultTarget;
  const remote = driver.remote(name);
  const gate =
    remote &&
    sessionGateFor(name, remote.remote.sessions, (value) => {
      rawInput.logger?.warn(
        { target: name, value: String(value) },
        "sessions() returned an invalid value; keeping the last good one",
      );
    });
  if (remote) {
    logRemoteSizing(rawInput.logger, name, remote.remote, {
      gate,
      concurrency: rawInput.concurrency,
    });
  }
  return {
    input: {
      ...rawInput,
      target: name,
      gate,
      maxPagesPerConnection: remote?.remote.maxPagesPerConnection,
    },
    name,
    remote,
  };
}

/** Apply the connection's cap without changing the target-wide session budget. */
export function connectionConcurrency(input: {
  concurrency?: number | undefined;
  maxPagesPerConnection?: number | undefined;
}): number | undefined {
  return input.maxPagesPerConnection === undefined
    ? input.concurrency
    : Math.min(input.concurrency ?? Infinity, input.maxPagesPerConnection);
}

/**
 * Load the preview once and read every story's resolved parameters
 * (`__STORYBOOK_PREVIEW__.extract()`), so the orchestrator can plan modes.
 */
export async function extractAll(
  input: ExtractInput,
  driver: TargetDriver,
  defaultTarget: CaptureTarget,
): Promise<Record<string, StoryParameters>> {
  const first = input.stories[0];
  if (!first) return {};
  const name = input.target ?? defaultTarget;
  assertReachable(name, driver.remote(name), input.storybookUrl);
  const browser = await driver.launch(name, input.logger, launchContextOf(input, "extract"));
  const server = await serve(input, browser, driver.remote(name) === undefined);
  return await finishing(
    async () =>
      await readParameters(browser, server.url, first.id, {
        custom: input.adapter,
        proxy: server.proxy,
      }),
    async (failed, error) => {
      await Promise.all([
        safeCloseBrowser(browser, failed ? "failed" : "finished", error),
        safeCloseServer(server),
      ]);
    },
  );
}

/** A target whose browser cannot route back to this host needs a URL; failing here names why. */
export function assertReachable(
  target: CaptureTarget,
  remote: RemoteTarget | undefined,
  storybookUrl: string | undefined,
): void {
  if (remote?.reach === "url" && storybookUrl === undefined) {
    throw new TargetLaunchError(
      target,
      "its browser cannot reach this host, so it needs a Storybook URL (a public origin and a secret to sign it) and none was given",
      { transient: true },
    );
  }
  if (storybookUrl !== undefined) {
    assertStorybookRoot(target, storybookUrl);
  }
}

/** The URL must be the build's directory root; refused before any browser connects. */
function assertStorybookRoot(target: CaptureTarget, storybookUrl: string): void {
  try {
    storybookBase(storybookUrl);
  } catch (error) {
    throw new TargetLaunchError(target, error instanceof Error ? error.message : errorText(error));
  }
}

/**
 * The loopback server, or the URL given; a server that cannot start closes the browser it was for.
 * A `local` browser also gets an egress proxy for its contexts, closed with the server.
 */
export async function serve(
  input: Pick<RunInput, "storybookDir" | "storybookUrl" | "staticCompression">,
  browser: Browser,
  local: boolean,
): Promise<Serving> {
  const serving = await serveBuild(input, browser);
  return local ? await withEgressProxy(serving, browser) : serving;
}

async function withEgressProxy(serving: Serving, browser: Browser): Promise<Serving> {
  const egress = await startEgressProxy({ base: serving.url }).catch(async (error: unknown) => {
    await Promise.all([safeCloseBrowser(browser, "failed", error), safeCloseServer(serving)]);
    throw error;
  });
  return {
    url: serving.url,
    proxy: egress.proxy,
    close: async () => {
      await Promise.all([egress.close(), serving.close()]);
    },
  };
}

async function serveBuild(
  input: Pick<RunInput, "storybookDir" | "storybookUrl" | "staticCompression">,
  browser: Browser,
): Promise<Serving> {
  if (input.storybookUrl !== undefined) {
    return {
      url: storybookBase(input.storybookUrl),
      close: async () => {
        await Promise.resolve();
      },
    };
  }
  return await createStaticServer(input.storybookDir, {
    compression: input.staticCompression,
  }).catch(async (error: unknown) => {
    await safeCloseBrowser(browser, "failed", error);
    throw error;
  });
}

async function readParameters(
  browser: Browser,
  baseUrl: string,
  storyId: string,
  options: { custom: StorySourceAdapter | undefined; proxy: ContextProxy | undefined },
): Promise<Record<string, StoryParameters>> {
  const adapter: StorySourceAdapter = options.custom ?? new StorybookAdapter();
  const page = await browser.newPage(proxyOption(options.proxy));
  await page.goto(adapter.buildUrl(baseUrl, storyId), { waitUntil: "networkidle" });
  await adapter.waitForReady?.(page);
  return await extractAllParameters(page as unknown as RuntimeParamsPage);
}

/** The driver's browser version; undefined for a driver (or test double) that does not report one. */
function browserVersionOf(browser: Browser): string | undefined {
  return typeof browser.version === "function" ? browser.version() : undefined;
}

/** This host's environment: a local browser renders on the machine the runner runs on. */
async function localEnvironment(browser: Browser): Promise<CaptureEnvironment> {
  return await detectCaptureEnvironment(browserVersionOf(browser));
}

async function runWithBrowser(
  input: RunInput,
  active: ActiveRun,
  browser: Browser,
  server: Serving,
  relaunch: () => Promise<Browser>,
): Promise<RenderResult> {
  active.browser = browser;
  const ctx = buildContext(browser, server.url, input);
  const captures: RenderedSnapshot[] = [];
  const failures: RenderResult["failures"] = [];
  return await finishing(
    async () => {
      await runAllCaptures(input, active, ctx, captures, failures, relaunch);
      return { captures, failures };
    },
    async (failed, error) => {
      active.browser = null;
      await ctx.pagePool?.dispose();
      // ctx.browser is the latest one: recycling replaces the browser mid-run.
      await Promise.all([
        safeCloseBrowser(ctx.browser, outcomeOf(active, failed), error),
        safeCloseServer(server),
      ]);
    },
  );
}

function buildContext(browser: Browser, baseUrl: string, input: RunInput): CaptureContext {
  return {
    browser,
    adapter: input.adapter ?? new StorybookAdapter(),
    baseUrl,
    navigationTimeoutMs: input.navigationTimeoutMs,
    executePlay: input.executePlay,
    playTimeoutMs: input.playTimeoutMs,
    runA11y: input.runA11y,
    ...(input.logger ? { logger: input.logger } : {}),
    runtimeParams: createRuntimeParamsState(),
    ...(input.contextProxy ? { contextProxy: input.contextProxy } : {}),
    ...(input.reusePages ? { pagePool: new PagePool(browser, input.contextProxy) } : {}),
  };
}

async function runAllCaptures(
  input: RunInput,
  active: ActiveRun,
  ctx: CaptureContext,
  captures: RenderedSnapshot[],
  failures: RenderResult["failures"],
  relaunch: () => Promise<Browser>,
): Promise<void> {
  // Bounded: one page per story x viewport all at once exhausts memory on large Storybooks.
  const jobs = input.stories.flatMap((story) =>
    resolveStoryViewports(story, input.viewports).map((viewport) => ({ story, viewport })),
  );
  // Batches drain in-flight pages, so the browser can be swapped between them.
  const batches = chunk(jobs, input.recycleBrowserEvery ?? DEFAULT_RECYCLE_BROWSER_EVERY);
  const pages = createPageLimiter({
    concurrency: connectionConcurrency(input),
    ...(input.gate === undefined ? {} : { gate: input.gate }),
    browser: engineOf(input.target ?? "chromium"),
    logger: input.logger,
  });
  try {
    await runBatches(batches, pages, input, active, ctx, { captures, failures, relaunch });
  } catch (error) {
    if (error instanceof RemoteBrowserLostError) {
      input.logger?.warn(
        { target: input.target },
        "remote browser lost; ending the pass so the job can be retried",
      );
    }
    throw error;
  } finally {
    pages.dispose();
  }
}

async function runBatches(
  batches: { story: StoryEntry; viewport: Viewport }[][],
  pages: ReturnType<typeof createPageLimiter>,
  input: RunInput,
  active: ActiveRun,
  ctx: CaptureContext,
  out: {
    captures: RenderedSnapshot[];
    failures: RenderResult["failures"];
    relaunch: () => Promise<Browser>;
  },
): Promise<void> {
  const switching = switchesStories(input, ctx);
  const stats: SwitchStats = { switched: 0, ended: {} };
  for (const [index, batch] of batches.entries()) {
    if (index > 0) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- recycle only between drained batches
      await recycleBrowser(active, ctx, out.relaunch, input.logger);
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- batches run one after another
    await (switching
      ? runSessions(batch, pages, { input, active, ctx, out, stats })
      : pages.each(
          batch,
          async (job) => await captureOne(input, active, ctx, job.story, job.viewport, out),
        ));
  }
  if (switching) {
    input.logger?.info(
      { switched: stats.switched, sessionsEnded: stats.ended },
      "story switching: captures taken by switching inside a loaded page",
    );
  }
}

/**
 * Whether this run switches stories inside loaded pages (ADR 0052): asked for, on a local target
 * (remote targets stay off until their own suite passes, decision 7) and the built-in Storybook
 * source (decision 2).
 */
function switchesStories(input: RunInput, ctx: CaptureContext): boolean {
  if (input.switchStories === undefined) return false;
  const local = input.retryRemoteCapture !== true;
  const storybook = ctx.adapter instanceof StorybookAdapter;
  if (!local || !storybook) {
    input.logger?.info(
      { remote: !local, customSource: !storybook },
      "story switching is not available for this target or story source; every story loads a fresh page",
    );
  }
  return local && storybook;
}

/** One batch as sessions, each sharing a page; a session runs on one page slot of the limiter. */
async function runSessions(
  batch: SessionJob[],
  pages: ReturnType<typeof createPageLimiter>,
  run: {
    input: RunInput;
    active: ActiveRun;
    ctx: CaptureContext;
    out: { captures: RenderedSnapshot[]; failures: RenderResult["failures"] };
    stats: SwitchStats;
  },
): Promise<void> {
  const { input, active, ctx } = run;
  const lanes =
    connectionConcurrency(input) ??
    recommendedPageConcurrency(undefined, engineOf(input.target ?? "chromium"));
  const sessions = planSwitchSessions(batch, {
    request: input.switchStories,
    executePlay: input.executePlay,
    lanes,
  });
  const check = (): void => {
    if (active.cancelled) throw new Error("Capture cancelled");
    if (lost(input, active, ctx)) throw new RemoteBrowserLostError();
  };
  await pages.each(sessions, async (session) => await runSession({ ...run, check }, session));
}

/**
 * Throw when the run was cancelled. A call, not an inline check: `cancel` flips the flag while this
 * run awaits, and narrowing would carry an earlier read of it across the `await`.
 */
function throwIfCancelled(active: ActiveRun): void {
  if (active.cancelled) throw new Error("Capture cancelled");
}

/** Swap in a fresh browser; the old one is closed first so two never coexist. */
async function recycleBrowser(
  active: ActiveRun,
  ctx: CaptureContext,
  relaunch: () => Promise<Browser>,
  logger: PlaywrightRenderInput["logger"],
): Promise<void> {
  throwIfCancelled(active);
  await ctx.pagePool?.dispose();
  await safeCloseBrowser(ctx.browser);
  // A cancel that arrived while the old browser closed must not start a new one.
  throwIfCancelled(active);
  ctx.browser = await relaunch();
  if (ctx.pagePool) ctx.pagePool = new PagePool(ctx.browser, ctx.contextProxy);
  active.browser = ctx.browser;
  logger?.info({}, "browser recycled");
}

/** Capture one story x viewport; resolves to whether it timed out (failures are recorded, not thrown). */
async function captureOne(
  input: RunInput,
  active: ActiveRun,
  ctx: CaptureContext,
  story: StoryEntry,
  viewport: Viewport,
  out: { captures: RenderedSnapshot[]; failures: RenderResult["failures"] },
): Promise<boolean> {
  if (active.cancelled) throw new Error("Capture cancelled");
  // A lost remote browser ends the pass: nothing more is scheduled on it, and nothing after the
  // drop is recorded as a story failure.
  if (lost(input, active, ctx)) throw new RemoteBrowserLostError();
  try {
    await pushCapture(ctx, story, viewport, out.captures, out.failures, input, active);
    return false;
  } catch (error) {
    if (lost(input, active, ctx)) throw new RemoteBrowserLostError();
    pushRenderFailure(
      out.failures,
      input,
      { storyId: story.id, viewportName: viewport.name },
      error,
      ctx,
    );
    return isTimeoutError(error instanceof TransientCaptureError ? error.cause : error);
  }
}

/** Whether this run is remote and its current browser has disconnected (`retryRemoteCapture` marks a remote run). */
function lost(input: RunInput, active: ActiveRun, ctx: CaptureContext): boolean {
  return browserLost(input.retryRemoteCapture === true, active, () => ctx.browser.isConnected());
}

async function pushCapture(
  ctx: CaptureContext,
  story: StoryEntry,
  viewport: Viewport,
  captures: RenderedSnapshot[],
  failures: RenderResult["failures"],
  input: RunInput,
  active: ActiveRun,
): Promise<void> {
  const startedAt = performance.now();
  const result = await screenshotWithRetry(ctx, story, viewport, input, active);
  await deliverCapture(input, { captures, failures }, viewport, { ...result, startedAt });
}

/** Retry capture only: delivery and accessibility reporting must never be repeated. */
export async function screenshotWithRetry(
  ctx: CaptureContext,
  story: StoryEntry,
  viewport: Viewport,
  input: RunInput,
  active: ActiveRun,
): ReturnType<typeof captureScreenshot> {
  try {
    const result = await captureScreenshot(ctx, story, viewport);
    if (active.cancelled || active.abort?.signal.aborted) throw new Error("Capture cancelled");
    return result;
  } catch (error) {
    if (
      !input.retryRemoteCapture ||
      !(error instanceof TransientCaptureError) ||
      active.cancelled ||
      active.abort?.signal.aborted ||
      !ctx.browser.isConnected()
    )
      throw error;
    return await freshScreenshot(ctx, story, viewport, input, active, error);
  }
}

async function freshScreenshot(
  ctx: CaptureContext,
  story: StoryEntry,
  viewport: Viewport,
  input: RunInput,
  active: ActiveRun,
  firstError: TransientCaptureError,
): ReturnType<typeof captureScreenshot> {
  const detail = {
    storyId: story.id,
    viewport: viewport.name,
    phase: firstError.phase,
    attempt: 2,
  };
  input.logger?.warn(detail, "retrying remote capture on a fresh page");
  try {
    const result = await captureScreenshot(ctx, story, viewport, true);
    if (active.cancelled || active.abort?.signal.aborted)
      throw new Error("Capture cancelled", { cause: firstError });
    input.logger?.info(detail, "remote capture retry succeeded");
    return result;
  } catch (retryError) {
    input.logger?.warn(detail, "remote capture retry failed");
    throw retryError;
  }
}
/** The host's sizing of a capture; a remote target runs elsewhere, so nothing is measured here. */
function logHostSizing(
  input: { logger?: PlaywrightRenderInput["logger"]; concurrency?: number | undefined },
  name: CaptureTarget,
  remote: RemoteTarget | undefined,
): void {
  if (!remote) {
    input.logger?.info(describeSizing({ ...input, browser: engineOf(name) }), "capture sizing");
  }
}
