import { DEFAULT_BROWSER, type RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { Viewport } from "../adapters/story-source.ts";
import type { CaptureContext } from "./pipeline-context.ts";

/** Engines of this run, primary (first) first. */
export function runBrowsers(ctx: CaptureContext): string[] {
  const listed = ctx.browsers && ctx.browsers.length > 0 ? ctx.browsers : [DEFAULT_BROWSER];
  return [...new Set(listed)];
}

export function primaryBrowser(ctx: CaptureContext): string {
  return runBrowsers(ctx)[0] ?? DEFAULT_BROWSER;
}

export function browserOf(capture: { browser?: string }): string {
  return capture.browser ?? DEFAULT_BROWSER;
}

/** The capture's axe violation texts as the JSON stored on the snapshot; null when there are none. */
export function a11yJsonOf(capture: { a11y?: string[] }): string | null {
  return capture.a11y && capture.a11y.length > 0 ? JSON.stringify(capture.a11y) : null;
}

/** JSON for the snapshot `mode` column: the globals a mode applied (null for plain viewports). */
export function modeJsonOf(viewport: Viewport | undefined): string | null {
  return viewport?.globals ? JSON.stringify(viewport.globals) : null;
}

/** The named project viewport, or a zero-sized stand-in when the renderer added its own. */
export function viewportByName(ctx: CaptureContext, name: string): Viewport {
  return ctx.viewports.find((v) => v.name === name) ?? { name, width: 0, height: 0 };
}

/** Captures split into the primary engine's, then everyone else's. */
export function capturesByPhase(ctx: CaptureContext): RenderedSnapshot[][] {
  const primary = primaryBrowser(ctx);
  const first = ctx.captures.filter((capture) => browserOf(capture) === primary);
  const rest = ctx.captures.filter((capture) => browserOf(capture) !== primary);
  return rest.length > 0 ? [first, rest] : [first];
}

/** Every story covered by a capture run, rendered or inherited. */
export function allStoryIds(ctx: CaptureContext): ReadonlySet<string> {
  const ids = new Set(ctx.captures.map((capture) => capture.story.id));
  for (const inherited of ctx.inherited ?? []) {
    ids.add(inherited.story.id);
  }
  return ids;
}
