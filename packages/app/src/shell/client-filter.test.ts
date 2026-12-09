import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { clientScript } from "./client-script.ts";

const PAGE = `<body>
  <input data-filter-input id="page">
  <div id="cards">
    <div data-filter-item data-filter-text="Button" id="card-button">Button</div>
    <div data-filter-item data-filter-text="Card" id="card-card">Card</div>
  </div>
  <div data-filter-scope id="side">
    <input data-filter-input id="side-input">
    <div data-filter-group id="group"><div data-filter-item data-filter-text="UI/Button" id="row-button">
      <a href="#card-button" data-filter-reveal id="jump">Button</a></div></div>
    <div data-filter-item data-filter-text="UI/Card" id="row-card"></div>
    <div data-filter-empty hidden id="side-empty"></div>
  </div>
  <details data-collapse-narrow open id="collapse"></details>
</body>`;

type Win = JSDOM["window"];

function load(matches: boolean): Win {
  const dom = new JSDOM(PAGE, { runScripts: "outside-only" });
  const { window } = dom;
  Object.assign(window, {
    __storyshelfShell: { readCookie: () => null, writeCookie: () => {}, applyTheme: () => {} },
    matchMedia: () => ({ matches, addEventListener: () => {} }),
  });
  window.eval(clientScript());
  return window;
}

function type(window: Win, id: string, value: string): void {
  const input = window.document.querySelector(`#${id}`) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
}

const hidden = (window: Win, id: string): boolean =>
  Boolean((window.document.querySelector(`#${id}`) as HTMLElement | null)?.hidden);

describe("library filters", () => {
  it("the page filter narrows cards and leaves the sidebar alone", () => {
    const window = load(false);
    type(window, "page", "card");
    expect(hidden(window, "card-button")).toBe(true);
    expect(hidden(window, "card-card")).toBe(false);
    expect(hidden(window, "row-button")).toBe(false);
    expect(hidden(window, "row-card")).toBe(false);
  });

  it("the sidebar filter narrows rows, hides an emptied group and shows its empty line", () => {
    const window = load(false);
    type(window, "side-input", "card");
    expect(hidden(window, "row-button")).toBe(true);
    expect(hidden(window, "group")).toBe(true);
    expect(hidden(window, "row-card")).toBe(false);
    expect(hidden(window, "card-button")).toBe(false);
    type(window, "side-input", "zzz");
    expect(hidden(window, "side-empty")).toBe(false);
  });

  it("following a jump link clears the page filter so the target card shows", () => {
    const window = load(false);
    type(window, "page", "card");
    expect(hidden(window, "card-button")).toBe(true);
    (window.document.querySelector("#jump") as HTMLElement).click();
    expect((window.document.querySelector("#page") as HTMLInputElement).value).toBe("");
    expect(hidden(window, "card-button")).toBe(false);
  });
});

const sidebarOpen = (matches: boolean): boolean | undefined =>
  (load(matches).document.querySelector("#collapse") as HTMLDetailsElement | null)?.open;

describe("narrow collapse", () => {
  it("closes the sidebar on a narrow screen and keeps it open on a wide one", () => {
    expect(sidebarOpen(true)).toBe(false);
    expect(sidebarOpen(false)).toBe(true);
  });
});
