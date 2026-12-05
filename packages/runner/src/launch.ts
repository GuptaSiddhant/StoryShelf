import { TargetLaunchError, type BrowserName } from "@storyshelf/core/adapter/capture-runner";
/** Starting a local engine, and telling a browser that would not start from one that crashed. */
import { errorText } from "@storyshelf/core/utils";
import type { Browser } from "playwright-core";
import type * as PlaywrightCoreModule from "playwright-core";
import type { LocalTarget } from "./targets.ts";

/**
 * Chromium flags: low-memory ones, plus one for reproducible pixels. Deliberately excludes
 * rendering-affecting flags (`--disable-gpu`, `--single-process`): they can shift pixels or crash
 * pages, which would show up as false visual diffs.
 *
 * `--disable-partial-raster` re-rasters a whole tile when part of it changes, so every pixel of a
 * screenshot comes from the final frame. With partial raster, a pixel just outside an invalidated
 * area keeps whatever an earlier frame drew there. With LCD text, a web font swapping in after the
 * fallback font was painted left the fallback glyph's colour fringe behind, so two fresh loads of
 * the same story differed by a few pixels depending on timing (#1605).
 */
export const CHROMIUM_ARGS: readonly string[] = [
  "--disable-dev-shm-usage",
  "--disable-extensions",
  "--disable-background-networking",
  "--mute-audio",
  "--disable-partial-raster",
];

/**
 * Playwright closes its browsers on SIGINT/SIGTERM/SIGHUP by default, which fails a render that a
 * graceful drain is still finishing (`TargetClosedError`). The host owns shutdown: it drains, then
 * closes every browser through `teardown`.
 */
const HOST_OWNS_SIGNALS = {
  handleSIGINT: false,
  handleSIGTERM: false,
  handleSIGHUP: false,
} as const;

/**
 * Launch `entry`'s engine. Playwright is loaded here, on first use, not at import: it costs
 * ~150 ms and tens of MB, which a server that only serves reviews or hosts Storybooks should not
 * pay at boot. A failure is a {@link TargetLaunchError}: the browser never started, so no story is
 * at fault and the job fails at once instead of going through crash isolation.
 */
export async function launchLocal(entry: LocalTarget): Promise<Browser> {
  try {
    const playwright = await loadPlaywright();
    return await launcherOf(entry.target, playwright)(entry.channel);
  } catch (error) {
    throw new TargetLaunchError(entry.target, firstLine(error), { cause: error });
  }
}

let loaded: Promise<typeof PlaywrightCoreModule> | undefined;

/** Load Playwright once, however many renders ask at the same time. */
export async function loadPlaywright(): Promise<typeof PlaywrightCoreModule> {
  loaded ??= import("playwright-core");
  return await loaded;
}

function launcherOf(
  engine: BrowserName,
  playwright: typeof PlaywrightCoreModule,
): (channel: string | undefined) => Promise<Browser> {
  if (engine === "firefox") {
    return async () => await playwright.firefox.launch(HOST_OWNS_SIGNALS);
  }
  if (engine === "webkit") {
    return async () => await playwright.webkit.launch(HOST_OWNS_SIGNALS);
  }
  // Containers ship a tiny /dev/shm; Chromium crashes (looks like OOM) unless it uses /tmp.
  return async (channel) =>
    await playwright.chromium.launch({
      ...HOST_OWNS_SIGNALS,
      args: [...CHROMIUM_ARGS],
      ...(channel === undefined ? {} : { channel }),
    });
}

/** Playwright's launch errors run to a screenful of install hints; the first line says what failed. */
function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : errorText(error);
  return (
    text
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim() ?? "the browser did not start"
  );
}
