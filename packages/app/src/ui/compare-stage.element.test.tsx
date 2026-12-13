import { Hono } from "hono";
import { JSDOM, type DOMWindow } from "jsdom";
import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { compareElementSource } from "./compare-stage.element.ts";
import { CompareStage } from "./components.tsx";

/**
 * `<shelf-compare>` on the real rendered markup, in jsdom (which implements custom elements), with
 * the exact source the browser gets. The listener ledger wraps `addEventListener` so a test can count
 * the listeners still live: one whose signal has aborted is gone.
 */
async function stageHtml(props: Partial<Parameters<typeof CompareStage>[0]> = {}): Promise<string> {
  const app = new Hono().get("/", (c): Response | Promise<Response> =>
    c.html(
      <CompareStage
        baselineSrc="/b.png"
        currentSrc="/c.png"
        diffSrc="/d.png"
        subject="Button / Primary"
        {...props}
      />,
    ),
  );
  return await (await app.request("/")).text();
}

interface Page {
  window: DOMWindow;
  doc: Document;
  /** Listeners added and not yet ended by their signal. */
  live: () => number;
}

/** Wrap `addEventListener` to keep every listener's signal: an aborted one is a removed listener. */
function recordSignals(window: DOMWindow): AbortSignal[] {
  const signals: AbortSignal[] = [];
  const { prototype } = window.EventTarget;
  const original: EventTarget["addEventListener"] = Reflect.get(prototype, "addEventListener");
  prototype.addEventListener = function addEventListener(
    this: EventTarget,
    ...args: Parameters<EventTarget["addEventListener"]>
  ): void {
    const options = args[2];
    if (typeof options === "object" && options.signal) signals.push(options.signal);
    original.apply(this, args);
  };
  return signals;
}

function boot(html: string, stored: Record<string, string> = {}): Page {
  const { window } = new JSDOM(`<body>${html}</body>`, {
    runScripts: "outside-only",
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  for (const [name, value] of Object.entries(stored)) window.localStorage.setItem(name, value);
  const signals = recordSignals(window);
  window.eval(compareElementSource());
  return {
    window,
    doc: window.document,
    live: () => signals.filter((signal) => !signal.aborted).length,
  };
}

function stage(page: Page): HTMLElement {
  const found = page.doc.querySelector<HTMLElement>("shelf-compare");
  if (!found) throw new Error("no stage");
  return found;
}

function click(page: Page, selector: string): void {
  page.doc.querySelector<HTMLElement>(selector)?.click();
}

function key(page: Page, value: string, target: EventTarget = page.doc): void {
  target.dispatchEvent(new page.window.KeyboardEvent("keydown", { key: value, bubbles: true }));
}

/** Listeners one connected stage binds: click, input, scroll (capture), pointerdown, keydown. */
const PER_STAGE = 5;

describe("<shelf-compare>", () => {
  it("ships source that parses, and defines the element once however often it runs", async () => {
    expect(new Script(compareElementSource())).toBeInstanceOf(Script);
    const page = boot(await stageHtml());
    page.window.eval(compareElementSource());
    expect(page.window.customElements.get("shelf-compare")).toBeDefined();
    expect(page.live()).toBe(PER_STAGE);
  });

  it("switches mode and zoom from its own buttons, presses them and remembers the choice", async () => {
    const page = boot(await stageHtml());
    click(page, '[data-compare-mode] [data-view-value="diff"]');
    click(page, '[data-compare-zoom] [data-view-value="200"]');
    expect([stage(page).dataset["view"], stage(page).dataset["zoom"]]).toEqual(["diff", "200"]);
    expect(
      page.doc
        .querySelector('[data-compare-mode] [data-view-value="diff"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(page.window.localStorage.getItem("ss_compare_mode")).toBe("diff");
  });

  it("restores the remembered mode on connect, but only one the stage allows", async () => {
    const remembered = boot(await stageHtml(), { ss_compare_mode: "onion" });
    expect(stage(remembered).dataset["view"]).toBe("onion");
    const single = boot(await stageHtml({ baselineSrc: null }), { ss_compare_mode: "onion" });
    expect(stage(single).dataset["view"]).toBe("split");
  });

  it("drives the swipe and onion custom properties from the sliders", async () => {
    const page = boot(await stageHtml());
    const swipe = page.doc.querySelector<HTMLInputElement>("[data-compare-swipe]");
    if (!swipe) throw new Error("no swipe range");
    swipe.value = "30";
    swipe.dispatchEvent(new page.window.Event("input", { bubbles: true }));
    expect(stage(page).style.getPropertyValue("--swipe")).toBe("30%");
  });

  it("flips on a click on the images, only in flip mode", async () => {
    const page = boot(await stageHtml());
    click(page, ".stage__grid");
    expect(stage(page).dataset["flip"]).toBe("current");
    key(page, "5");
    click(page, ".stage__grid");
    expect(stage(page).dataset["flip"]).toBe("baseline");
  });
});

describe("<shelf-compare> keyboard", () => {
  it("takes its keys from the document, not while typing", async () => {
    const page = boot(`${await stageHtml()}<input id="box" />`);
    key(page, "2");
    expect(stage(page).dataset["view"]).toBe("swipe");
    key(page, "3", page.doc.querySelector("#box") ?? page.doc);
    expect(stage(page).dataset["view"]).toBe("swipe");
  });

  it("zooms with f, + and -, but not while a dialog is open", async () => {
    const page = boot(`${await stageHtml()}<dialog></dialog>`);
    key(page, "f");
    key(page, "+");
    expect(stage(page).dataset["zoom"]).toBe("200");
    page.doc.querySelector("dialog")?.setAttribute("open", "");
    key(page, "-");
    expect(stage(page).dataset["zoom"]).toBe("200");
  });

  it("leaves the keys to the visible stage when a comparison source is hidden", async () => {
    const html = await stageHtml();
    const page = boot(`<div hidden>${html}</div><div>${html}</div>`);
    key(page, "4");
    const [hidden, shown] = [...page.doc.querySelectorAll<HTMLElement>("shelf-compare")];
    expect([hidden?.dataset["view"], shown?.dataset["view"]]).toEqual(["split", "diff"]);
  });
});

describe("<shelf-compare> lifecycle", () => {
  it("survives 50 HTMX-style swaps with the listeners of exactly one stage", async () => {
    const html = await stageHtml();
    const page = boot(`<div id="review-canvas">${html}</div>`);
    for (let swap = 0; swap < 50; swap += 1) {
      const canvas = page.doc.querySelector("#review-canvas");
      if (canvas) canvas.outerHTML = `<div id="review-canvas">${html}</div>`;
    }
    expect(page.live()).toBe(PER_STAGE);
    // The keydown listeners of the 50 removed stages are gone: one key moves the one stage.
    key(page, "2");
    expect(stage(page).dataset["view"]).toBe("swipe");
  });

  it("re-binds on a move without stacking listeners (a stacked flip would toggle twice)", async () => {
    const page = boot(`<div id="a">${await stageHtml()}</div><div id="b"></div>`);
    const element = stage(page);
    for (let move = 0; move < 3; move += 1) {
      page.doc.querySelector(move % 2 ? "#a" : "#b")?.append(element);
    }
    expect(page.live()).toBe(PER_STAGE);
    key(page, "5");
    click(page, ".stage__grid");
    expect(element.dataset["flip"]).toBe("baseline");
  });

  it("ends every listener when the stage leaves the document", async () => {
    const page = boot(await stageHtml());
    const element = stage(page);
    element.remove();
    expect(page.live()).toBe(0);
    key(page, "2");
    expect(element.dataset["view"]).toBe("split");
  });
});
