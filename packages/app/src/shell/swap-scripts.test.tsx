import { Hono } from "hono";
import { type DOMWindow, JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { css, Style } from "../ui/css.ts";
import { bootScript } from "./boot-script.ts";
import { clientScript } from "./client-script.ts";

const NONCE = "cmVzcG9uc2Utbm9uY2U+/w==";
const POLICY = `script-src 'nonce-${NONCE}' 'strict-dynamic'; object-src 'none'`;

/** A shell page with the client script running and a stand-in for the loaded htmx. */
function shell(body = "<main></main>"): { window: DOMWindow; config: Record<string, unknown> } {
  const dom = new JSDOM(
    `<head><style id="storyshelf-css">.a{x:1}</style></head><body>${body}</body>`,
    { runScripts: "outside-only", url: "https://shelf.test/" },
  );
  const config: Record<string, unknown> = { allowEval: true };
  Object.assign(dom.window, { htmx: { config } });
  dom.window.eval(bootScript());
  dom.window.eval(clientScript());
  return { window: dom.window, config };
}

/** What HTMX is given to swap in for an answer with this body and policy header. */
function swapped(
  serverResponse: string,
  policy: string | null = POLICY,
): { html: string; sheet: string | null | undefined } {
  const { window } = shell();
  const detail = {
    target: window.document.querySelector("main"),
    serverResponse,
    xhr: { status: 200, getResponseHeader: (): string | null => policy },
  };
  window.document.body.dispatchEvent(
    new window.CustomEvent("htmx:beforeSwap", { bubbles: true, detail }),
  );
  return {
    html: detail.serverResponse,
    sheet: window.document.querySelector("#storyshelf-css")?.textContent,
  };
}

/** The scripts in `html` that HTMX would run (it skips a type that is not JavaScript). */
function runnable(html: string): string[] {
  const { document } = new JSDOM(html).window;
  return [...document.querySelectorAll("script")]
    .filter((script) => script.type === "")
    .map((script) => script.outerHTML);
}

describe("htmx under the script policy", () => {
  it("evaluates nothing, stays on this origin, and keeps no page copy for Back", () => {
    expect(shell().config).toMatchObject({
      allowEval: false,
      selfRequestsOnly: true,
      historyCacheSize: 0,
      refreshOnHistoryMiss: true,
    });
  });

  it("keeps a script that opens with the nonce of the answer's own policy", () => {
    const own = `<p>a</p><script nonce="${NONCE}">go()</script>`;
    expect(swapped(own).html).toBe(own);
  });

  it.each([
    ["no nonce", `<script>evil()</script>`],
    ["an external script", `<script src="/evil.js"></script>`],
    ["another nonce", `<script nonce="guess">evil()</script>`],
    ["mixed case", `<ScRiPt>evil()</ScRiPt>`],
    ["a slash", `<script/src=/evil.js></script>`],
    ["its own type", `<script type="module">evil()</script>`],
    // Unclosed markup that swallows the page's next script must not borrow its nonce.
    ["a dangling tag", `<script src=/evil.js a=<script nonce="${NONCE}">go()</script>`],
  ])("makes an injected script inert: %s", (_name, html) => {
    expect(runnable(swapped(html).html)).toEqual([]);
  });

  it("makes every script inert when the answer sends no policy", () => {
    const html = `<script nonce="${NONCE}">go()</script>`;
    expect(runnable(swapped(html, null).html)).toEqual([]);
  });

  it("leaves other tags alone", () => {
    const html = "<scripted-note>x</scripted-note><p>&lt;script&gt;</p>";
    expect(swapped(html).html).toBe(html);
  });
});

describe("the styles of a swapped fragment", () => {
  const box = css`
    /* swap-box */
    color: red;
    &:hover {
      content: "</b>";
    }
  `;

  it("takes them out of the script hono/css opens a fragment with", async () => {
    const app = new Hono().get("/", (c) => c.html(<div class={box}>x</div>));
    const html = await (await app.request("/")).text();
    // Pins the shape hono/css writes: if it changes, `takeFragmentCss` has to follow.
    expect(html).toMatch(/^<script>document\.querySelector\('#storyshelf-css'\)/u);
    const result = swapped(html);
    expect(result.html).toMatch(/^<div class="ss-swap-box-/u);
    expect(result.sheet).toContain(".a{x:1}.ss-swap-box-");
    expect(result.sheet).toContain("color:red");
  });

  it("still merges a fragment that brings its own style sheet", async () => {
    const app = new Hono().get("/", (c) =>
      c.html(
        <>
          <Style />
          <div class={box}>x</div>
        </>,
      ),
    );
    const result = swapped(await (await app.request("/")).text());
    expect(result.html).toMatch(/^<div class="ss-swap-box-/u);
    expect(result.sheet).toContain("color:red");
  });
});

/** Whether HTMX may send the poll of a block whose disclosure has this `open` attribute. */
function confirmed(open: string): boolean {
  const { window } = shell(
    `<div id="p" data-poll-while-open><details ${open}><summary>s</summary></details></div>`,
  );
  const event = new window.CustomEvent("htmx:confirm", { bubbles: true, cancelable: true });
  return window.document.querySelector("#p")?.dispatchEvent(event) ?? false;
}

describe("polling while a disclosure is open", () => {
  it("asks only while it is open", () => {
    expect(confirmed("open")).toBe(true);
    expect(confirmed("")).toBe(false);
  });
});
