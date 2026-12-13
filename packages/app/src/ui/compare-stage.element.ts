import { shelfElementBase, type ShelfElementClass } from "./shelf-element.ts";

/**
 * `<shelf-compare>`: the behaviour of the comparison stage (`compare-stage.tsx`) as a light-DOM
 * custom element (spike #1660). The server renders every node; the element only adds behaviour:
 * mode and zoom switches, the swipe and onion sliders, the draggable wipe knob, click-to-flip,
 * synchronised pane scrolling and the stage's keyboard keys (1-5, f, +, -, t).
 *
 * Every listener is bound in `connect(signal)` with the signal of an `AbortController` that
 * `disconnectedCallback` aborts, so an HTMX swap that removes a stage drops all of its listeners and
 * one that inserts a stage wires it, with no `htmx:afterSwap` re-init and no `data-ready` guard.
 *
 * The browser gets this file's functions as source text (`compareElementSource`): each function
 * below must be self-contained, referring only to its arguments, browser globals and the other
 * functions listed in `ELEMENT_PARTS`. No module-level constant is visible in the browser.
 */
export function compareElementSource(): string {
  const parts = [shelfElementBase, ...ELEMENT_PARTS].map(String).join("\n");
  // By `.name`, never a literal: a minifier (Storybook's production build) renames the functions.
  const define = `${defineCompareElement.name}(window,${shelfElementBase.name}(window));`;
  return `(function(){\n${parts}\n${define}\n})();`;
}

/** The tag the server renders and the browser defines. */
export const COMPARE_TAG = "shelf-compare";

/** The comparison modes, in key order (1-5). */
function compareModes(): string[] {
  return ["split", "swipe", "onion", "diff", "flip"];
}

/** The zoom levels, in `f` cycle order. Keep in sync with `ZOOMS` in `compare-stage.tsx`. */
function compareZooms(): string[] {
  return ["fit", "100", "200", "400"];
}

function remember(key: string, value: string): void {
  try {
    globalThis.localStorage.setItem(key, value);
  } catch {
    /* storage can be unavailable (a private window): the choice is not remembered */
  }
}

function recall(key: string): string | null {
  try {
    return globalThis.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Mark `value` as the pressed button of a segmented group. */
function pressSegment(group: Element | null, value: string): void {
  for (const button of group?.querySelectorAll("[data-view-value]") ?? []) {
    if (button instanceof globalThis.HTMLElement) {
      button.setAttribute("aria-pressed", String(button.dataset["viewValue"] === value));
    }
  }
}

/** `data-modes` / `data-zooms` on the stage: what it allows (absent: everything). */
function stageAllows(stage: Element, attribute: string, value: string): boolean {
  const list = stage.getAttribute(attribute);
  return !list || list.split(",").includes(value);
}

/** Show `value` (a mode or zoom) when the stage allows it, and optionally remember it. */
function applyChoice(
  stage: HTMLElement,
  kind: "mode" | "zoom",
  value: string,
  persist: boolean,
): void {
  const attribute = kind === "mode" ? "data-view" : "data-zoom";
  if (!stageAllows(stage, kind === "mode" ? "data-modes" : "data-zooms", value)) {
    return;
  }
  stage.setAttribute(attribute, value);
  pressSegment(
    stage.querySelector(kind === "mode" ? "[data-compare-mode]" : "[data-compare-zoom]"),
    value,
  );
  if (persist) {
    remember(kind === "mode" ? "ss_compare_mode" : "ss_compare_zoom", value);
  }
}

/** Restore the mode and zoom the reviewer last chose (on any stage). */
function restoreChoices(stage: HTMLElement): void {
  const mode = recall("ss_compare_mode");
  if (mode && compareModes().includes(mode)) {
    applyChoice(stage, "mode", mode, false);
  }
  const zoom = recall("ss_compare_zoom");
  if (zoom && compareZooms().includes(zoom)) {
    applyChoice(stage, "zoom", zoom, false);
  }
}

/** Move the zoom `delta` steps, clamped (`+` / `-`), or cycle forward (`f`, `wrap`). */
function stepZoom(stage: HTMLElement, delta: number, wrap: boolean): void {
  const zooms = compareZooms();
  const at = zooms.indexOf(stage.dataset["zoom"] ?? "fit");
  const next = wrap
    ? (at + delta) % zooms.length
    : Math.max(0, Math.min(zooms.length - 1, at + delta));
  applyChoice(stage, "zoom", zooms[next] ?? "fit", true);
}

function toggleFlip(stage: HTMLElement): void {
  stage.dataset["flip"] = stage.dataset["flip"] === "baseline" ? "current" : "baseline";
}

/** A click on a mode or zoom button, or on the images while flipping. */
function onStageClick(stage: HTMLElement, event: Event): void {
  const target = event.target instanceof globalThis.Element ? event.target : null;
  const button = target?.closest<HTMLElement>("[data-view-value]");
  const value = button?.dataset["viewValue"];
  if (button && value && button.closest("[data-compare-mode]")) {
    applyChoice(stage, "mode", value, true);
  } else if (button && value && button.closest("[data-compare-zoom]")) {
    applyChoice(stage, "zoom", value, true);
  } else if (target?.closest(".stage__grid") && stage.dataset["view"] === "flip") {
    toggleFlip(stage);
  }
}

/** The swipe and onion sliders drive the `--swipe` / `--onion` custom properties. */
function onStageInput(stage: HTMLElement, event: Event): void {
  const input = event.target instanceof globalThis.HTMLInputElement ? event.target : null;
  if (input?.matches("[data-compare-swipe]")) {
    stage.style.setProperty("--swipe", `${input.value}%`);
  } else if (input?.matches("[data-compare-onion]")) {
    stage.style.setProperty("--onion", String(Number(input.value) * 0.01));
  }
}

/** Scroll every other pane to match the one that scrolled (scroll does not bubble: capture it). */
function onPaneScroll(stage: HTMLElement, event: Event): void {
  const pane = event.target instanceof globalThis.Element ? event.target : null;
  if (!pane?.matches(".stage__pane") || stage.dataset["scrollLock"] !== undefined) {
    return;
  }
  stage.dataset["scrollLock"] = "";
  for (const other of stage.querySelectorAll(".stage__pane")) {
    if (other !== pane) {
      other.scrollTop = pane.scrollTop;
      other.scrollLeft = pane.scrollLeft;
    }
  }
  globalThis.requestAnimationFrame(() => {
    delete stage.dataset["scrollLock"];
  });
}

/** Put the wipe divider at `clientX` and mirror it into the (accessible) range slider. */
function wipeTo(stage: HTMLElement, clientX: number): void {
  const pane = stage.querySelector('.stage__pane[data-pane="current"]');
  const rect = pane?.getBoundingClientRect();
  const percent = rect?.width
    ? Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100))
    : 50;
  stage.style.setProperty("--swipe", `${percent}%`);
  const range = stage.querySelector<HTMLInputElement>("[data-compare-swipe]");
  if (range) {
    range.value = String(Math.round(percent));
  }
}

/** Follow one drag of the knob until the pointer lets go or the element leaves the document. */
function followDrag(stage: HTMLElement, knob: Element, signal: AbortSignal): void {
  const drag = new AbortController();
  const options = { signal: AbortSignal.any([signal, drag.signal]) };
  const end = (): void => {
    drag.abort();
  };
  knob.addEventListener(
    "pointermove",
    (move) => {
      wipeTo(stage, (move as PointerEvent).clientX);
    },
    options,
  );
  knob.addEventListener("pointerup", end, options);
  knob.addEventListener("pointercancel", end, options);
}

/** Drag the knob with pointer capture (the drag keeps working when the pointer leaves it). */
function onKnobDown(stage: HTMLElement, event: PointerEvent, signal: AbortSignal): void {
  const target = event.target instanceof globalThis.Element ? event.target : null;
  const knob = target?.closest("[data-compare-knob]");
  if (!knob) {
    return;
  }
  event.preventDefault();
  knob.setPointerCapture(event.pointerId);
  wipeTo(stage, event.clientX);
  followDrag(stage, knob, signal);
}

/** True while typing in a field, so a letter is text, not a shortcut. */
function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof globalThis.HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/** The stage the keyboard drives: the first one not inside a hidden comparison source. */
function isKeyboardStage(stage: HTMLElement): boolean {
  const visible = [...stage.ownerDocument.querySelectorAll("shelf-compare")].find(
    (each) => !each.closest("[hidden]"),
  );
  return visible === stage;
}

/** The stage keys; true when the key was handled. */
function stageKey(stage: HTMLElement, key: string): boolean {
  const mode = compareModes()[Number(key) - 1];
  if (/^[1-5]$/u.test(key) && mode) {
    applyChoice(stage, "mode", mode, true);
  } else if (key === "f" || key === "+" || key === "=" || key === "-" || key === "_") {
    stepZoom(stage, key === "-" || key === "_" ? -1 : 1, key === "f");
  } else if (key === "t" && stage.dataset["view"] === "flip") {
    toggleFlip(stage);
  } else if (key === "t") {
    applyChoice(stage, "mode", "flip", true);
  } else {
    return false;
  }
  return true;
}

function onStageKey(stage: HTMLElement, event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) {
    return;
  }
  if (stage.ownerDocument.querySelector("dialog[open]") || !isKeyboardStage(stage)) {
    return;
  }
  if (stageKey(stage, event.key)) {
    event.preventDefault();
  }
}

/** Bind every listener of one connected stage, all ended by `signal`. */
function connectStage(stage: HTMLElement, signal: AbortSignal): void {
  restoreChoices(stage);
  stage.addEventListener(
    "click",
    (event) => {
      onStageClick(stage, event);
    },
    { signal },
  );
  stage.addEventListener(
    "input",
    (event) => {
      onStageInput(stage, event);
    },
    { signal },
  );
  stage.addEventListener(
    "scroll",
    (event) => {
      onPaneScroll(stage, event);
    },
    { signal, capture: true },
  );
  stage.addEventListener(
    "pointerdown",
    (event) => {
      onKnobDown(stage, event, signal);
    },
    { signal },
  );
  stage.ownerDocument.addEventListener(
    "keydown",
    (event) => {
      onStageKey(stage, event);
    },
    { signal },
  );
}

/**
 * Define `<shelf-compare>` in `win`, once (a re-run of the shell script is a no-op). The base class
 * is an argument, not an import: a test runner rewrites imported names, which the source text keeps.
 */
export function defineCompareElement(win: typeof globalThis, Base: ShelfElementClass): void {
  if (win.customElements.get("shelf-compare")) {
    return;
  }
  win.customElements.define(
    "shelf-compare",
    class ShelfCompare extends Base {
      override connect(signal: AbortSignal): void {
        connectStage(this, signal);
      }
    },
  );
}

/** The functions the browser source is made of (see the module comment). */
const ELEMENT_PARTS: Array<(...args: never[]) => unknown> = [
  compareModes,
  compareZooms,
  remember,
  recall,
  pressSegment,
  stageAllows,
  applyChoice,
  restoreChoices,
  stepZoom,
  toggleFlip,
  onStageClick,
  onStageInput,
  onPaneScroll,
  wipeTo,
  followDrag,
  onKnobDown,
  isTyping,
  isKeyboardStage,
  stageKey,
  onStageKey,
  connectStage,
  defineCompareElement,
];
