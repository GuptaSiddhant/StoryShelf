/**
 * Spike #1660, gated by RUN_INTEGRATION=1: `<shelf-compare>` in real Chromium, with real htmx and
 * the real client asset, under a CSP that allows no inline script. A canvas polls itself and swaps
 * its stage (`outerHTML`, as triage polling and snapshot navigation do); the checks read the
 * browser's own listener table (CDP `DOMDebugger.getEventListeners`) and heap (`queryObjects` after
 * a forced GC), so a stacked listener or a retained, detached stage would show.
 */
import { serve, type ServerType } from "@hono/node-server";
import { Hono } from "hono";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type CDPSession, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assetManifest } from "../asset-manifest.ts";
import { CompareStage } from "./components.tsx";
import { Style } from "./css.ts";

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:";
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";

const Stage = (): ReturnType<typeof CompareStage> => (
  <CompareStage baselineSrc={PIXEL} currentSrc={PIXEL} diffSrc={PIXEL} subject="Button / Primary" />
);

/** The canvas: reloads itself `left` more times, each a fresh stage swapped in by `outerHTML`. */
const Canvas = ({ left }: { left: number }): ReturnType<typeof CompareStage> => (
  <div
    id="review-canvas"
    data-left={String(left)}
    hx-get={`/canvas?left=${left - 1}`}
    hx-trigger={left > 0 ? "load delay:10ms" : "none"}
    hx-swap="outerHTML"
  >
    <Stage />
  </div>
);

function app(): Hono {
  const hono = new Hono();
  hono.use(async (c, next) => {
    await next();
    c.header("Content-Security-Policy", CSP);
  });
  hono.get("/", (c) =>
    c.html(
      <html lang="en">
        <head>
          <title>shelf-compare</title>
          <Style />
        </head>
        <body>
          <Canvas left={Number(c.req.query("left") ?? 0)} />
          <script src={assetManifest.htmx.href} />
          <script src={assetManifest.client.href} />
        </body>
      </html>,
    ),
  );
  // A fragment carries its own collected `<style>`, as the app's swaps do; without one, hono/css
  // would append late classes with an inline `<script>`, which this CSP blocks.
  hono.get("/canvas", (c) =>
    c.html(
      <>
        <Style />
        <Canvas left={Number(c.req.query("left") ?? 0)} />
      </>,
    ),
  );
  hono.get(assetManifest.htmx.href, (c) =>
    c.body(assetManifest.htmx.source, 200, { "content-type": "text/javascript" }),
  );
  hono.get(assetManifest.client.href, (c) =>
    c.body(assetManifest.client.source, 200, { "content-type": "text/javascript" }),
  );
  return hono;
}

/** Listeners of `type` on `document`, from the browser's own table. */
async function documentListeners(cdp: CDPSession, type: string): Promise<number> {
  const { result } = await cdp.send("Runtime.evaluate", { expression: "document" });
  const { listeners } = await cdp.send("DOMDebugger.getEventListeners", {
    objectId: result.objectId ?? "",
  });
  return listeners.filter((listener) => listener.type === type).length;
}

/** `<shelf-compare>` instances alive after a forced GC (attached or not). */
async function liveStages(cdp: CDPSession): Promise<number> {
  await cdp.send("HeapProfiler.collectGarbage");
  const { result } = await cdp.send("Runtime.evaluate", {
    expression: "customElements.get('shelf-compare').prototype",
  });
  const { objects } = await cdp.send("Runtime.queryObjects", {
    prototypeObjectId: result.objectId ?? "",
  });
  const { result: count } = await cdp.send("Runtime.callFunctionOn", {
    objectId: objects.objectId ?? "",
    functionDeclaration: "function(){ return this.length; }",
    returnByValue: true,
  });
  return Number(count.value);
}

/** The server, the browser and the console errors of every page opened in it. */
interface Harness {
  open: (path: string) => Promise<{ page: Page; cdp: CDPSession }>;
  /** A page with JavaScript off. */
  openStatic: (path: string) => Promise<Page>;
  violations: string[];
  close: () => Promise<void>;
}

async function listen(server: ServerType): Promise<string> {
  await new Promise<void>((resolve) => {
    server.once("listening", () => {
      resolve();
    });
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function startHarness(): Promise<Harness> {
  const server = serve({ fetch: app().fetch, port: 0, hostname: "127.0.0.1" });
  const base = await listen(server);
  const browser: Browser = await chromium.launch();
  const violations: string[] = [];
  const open = async (path: string): Promise<{ page: Page; cdp: CDPSession }> => {
    const page = await browser.newPage();
    page.on("console", (message) => {
      if (message.type() === "error") violations.push(message.text());
    });
    await page.goto(`${base}${path}`);
    return { page, cdp: await page.context().newCDPSession(page) };
  };
  const openStatic = async (path: string): Promise<Page> => {
    const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
    await page.goto(`${base}${path}`);
    return page;
  };
  const close = async (): Promise<void> => {
    await browser.close();
    server.close();
  };
  return { open, openStatic, violations, close };
}

/** `keydown` listeners on `document` of a page that never swapped: the baseline to compare with. */
async function freshKeydownListeners(on: Harness): Promise<number> {
  const { page, cdp } = await on.open("/");
  const count = await documentListeners(cdp, "keydown");
  await page.close();
  return count;
}

/** Drag the wipe knob to a quarter of the current pane's width. */
async function dragKnobToQuarter(page: Page): Promise<void> {
  const pane = await page.locator('.stage__pane[data-pane="current"]').boundingBox();
  const knob = await page.locator("[data-compare-knob]").boundingBox();
  if (!pane || !knob) throw new Error("no layout");
  const y = knob.y + knob.height / 2;
  await page.mouse.move(knob.x + knob.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(pane.x + pane.width * 0.25, y, { steps: 5 });
  await page.mouse.up();
}

const gated = describe.skipIf(process.env["RUN_INTEGRATION"] !== "1");
let harness: Harness;

gated("<shelf-compare> in Chromium under script-src 'self'", () => {
  beforeAll(async () => {
    harness = await startHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  it("works with no CSP violation", async () => {
    const { page } = await harness.open("/");
    await page.click('[data-compare-mode] [data-view-value="swipe"]');
    await page.keyboard.press("4");
    expect(await page.getAttribute("shelf-compare", "data-view")).toBe("diff");
    expect(harness.violations).toEqual([]);
    await page.close();
  });

  it("swaps the stage 60 times with one keydown listener and one live stage", async () => {
    const before = await freshKeydownListeners(harness);
    const { page, cdp } = await harness.open("/?left=60");
    await page.waitForSelector('#review-canvas[data-left="0"]', { timeout: 30_000 });
    expect(await documentListeners(cdp, "keydown")).toBe(before);
    expect(await liveStages(cdp)).toBe(1);
    await page.keyboard.press("2");
    expect(await page.getAttribute("shelf-compare", "data-view")).toBe("swipe");
    expect(harness.violations).toEqual([]);
    await page.close();
  });

  it("drags the wipe knob with pointer capture", async () => {
    const { page } = await harness.open("/");
    await page.click('[data-compare-mode] [data-view-value="swipe"]');
    await dragKnobToQuarter(page);
    expect(Number(await page.inputValue("[data-compare-swipe]"))).toBeCloseTo(25, -1);
    await page.close();
  });

  it("without JavaScript shows both images side by side, controls inert", async () => {
    const page = await harness.openStatic("/");
    expect(await page.getAttribute("shelf-compare", "data-view")).toBe("split");
    expect(await page.locator(".stage__pane[data-pane='baseline']").isVisible()).toBe(true);
    expect(await page.locator(".stage__pane[data-pane='current']").isVisible()).toBe(true);
    expect(await page.locator("[data-compare-mode]").isVisible()).toBe(true);
    await page.close();
  });
});
