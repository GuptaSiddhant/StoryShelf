# ADR 0057: Light-DOM Custom Elements for Stateful UI Widgets

## Status

Proposed (2026-12-13, architect). The owner asked on 13 Dec for an ADR "after testing an existing
component in a spike". The spike is #1660 (draft PR #1662, not merged). This ADR amends ADR 0012
(shell and review workspace) and the "no client framework, no UI build step" line in
`docs/architecture/ui.md` and `tech-stack.md`. Implementation waits until after the public launch
(1 Jan 2027): it is a refactor with no user-visible change.

## Context

The app's client behaviour is about 830 lines of JavaScript held as strings in
`packages/app/src/shell/` (2026-12-13, `main`):

- `client-script.ts` (554 lines): filter, dropdown, dialog, copy, toast, preview, theme and more;
- `review-script.ts` (212 lines, 192 of code): the compare stage (mode, zoom, swipe, onion, flip,
  synchronised scroll, stage keys), the comparison-source switch and the global review keys;
- `boot-script.ts` (66 lines): the pre-paint theme, inlined in `shell/document.tsx`.

Everything is wired by `data-*` attributes and delegated `document` listeners. Each widget registers
an entry in `inits`, guards itself with `data-ready`, and is re-initialised after `htmx:afterSwap`.
The scripts are served as one first-party asset, `/assets/client-<hash>.js`.

The spike converted the most stateful widget, the compare stage, into `<shelf-compare>`, a custom
element in the light DOM, and measured it. Findings (all from PR #1662):

1. **Lifecycle.** `connectedCallback` and `disconnectedCallback` replace the `inits`/`data-ready`/
   `afterSwap` bookkeeping. After 60 real HTMX `outerHTML` swaps in Chromium, the `document` keydown
   listeners stay at the fresh-page count and one live element remains after GC. With the abort
   removed, the same test reports 61 listeners, so the test does detect a leak.
2. **Today's script does not leak either.** The gain is ownership, typing and testability, not a
   bug fix.
3. **Cost.** The compare behaviour grows from 116 lines of JS-in-a-string to 283 lines of typed TS
   (oxfmt style and the 10-statement limit, not extra logic). The shipped asset grows by 661 B gzip
   unminified.
4. **Delivery by `Function.prototype.toString` is fragile.** It broke twice:
   - vitest rewrites imported names;
   - Storybook's minified production build renamed a function and threw a `ReferenceError` that
     the dev-server smoke (529/529 stories) did not catch.
5. **Styling and ratchets.** Light DOM keeps hono/css classes and theme tokens working.
   `ui/consistency.test.ts` needed no change. oxlint needs `globalThis.HTMLElement` and similar for DOM
   globals, and the test relaxations do not cover `*.test.tsx`.
6. **Testing.** jsdom (already used) implements `customElements`. Eleven behaviour tests on the real
   server-rendered markup run in about 0.3 s. Four gated Chromium tests cover drag, the listener
   table and heap, CSP and JS-off.
7. **CSP.** The element runs with zero violations under `script-src 'self'`. The app as a whole does
   not yet: the boot script is inline, and hono/css emits an inline `<script>` for a fragment without
   its own `<Style />`.
8. **Progressive enhancement is unchanged.** Before the script runs, the server-rendered stage shows
   side by side with inert controls, as today.

## Decision

1. **Stateful, per-instance widgets become light-DOM custom elements.** A widget that keeps state per
   instance (a mode, a drag, a timer, its own keys) is an element. Document-wide behaviour stays as
   delegated `document` listeners:
   - CSRF header, theme menu, dropdown outside-click and Escape;
   - toasts and flash, form loading state, focus after swap;
   - the subnav `<select>`, the origin report and the global review keys.

   An element would add ceremony there without adding ownership.

2. **Light DOM only, no shadow DOM.** Elements style through hono/css classes and the theme tokens
   like every other component. The consistency ratchet applies unchanged.
3. **No library.** One base class, `ShelfElement` (`ui/elements/base.ts`):
   - it is an `abstract class ShelfElement extends HTMLElement` with a private `AbortController`;
   - `connectedCallback` aborts any previous controller, creates a new one and calls
     `abstract connect(signal: AbortSignal): void`;
   - `disconnectedCallback` aborts it;
   - every listener, including those on `document`, is bound with `{ signal }`;
   - a per-gesture listener uses `AbortSignal.any([signal, gesture.signal])`;
   - attribute observation (`observedAttributes`) is added only when a widget needs it.
4. **The server renders all markup.** An element adds behaviour to the HTML it is given. It never
   renders or fetches its own markup: content changes are an HTMX swap or a server-rendered page.
   The page works, inert, before the script runs.
5. **Naming and layout:**
   - tags are `shelf-<component>` and classes `Shelf<Component>` ("Shelf", never "SS");
   - `customElements.define` is guarded with `customElements.get`;
   - `ui/<component>.element.ts` sits beside `ui/<component>.tsx`, which renders the tag;
   - one entry, `ui/elements/index.ts`, imports every element;
   - `src/ui/` stays presentational, and the elements import nothing from `store.ts`, `routers/`,
     `pages/` or `shell/`.
6. **Elements are bundled, not stringified.** `ui/elements/index.ts` is built by rolldown into
   `/assets/elements-<hash>.js`, minified and content-hashed, recorded in the asset manifest like
   `client-<hash>.js`, and served first-party with `script-src 'self'`.
   - `apps/dev-server` gains a small on-start (and on-change) bundle of that one entry. Everything
     else still runs from TS source.
   - Storybook loads the same built entry.
   - `Function.prototype.toString` delivery is not used for elements.
7. **Tests.** Each element has:
   - a colocated `<component>.element.test.ts(x)` that runs the bundled source in jsdom on markup
     from the real component (behaviour, lifecycle across swaps, removal);
   - a gated `<component>.element.browser.integration.test.tsx` (Chromium) only when the behaviour
     depends on layout, pointer capture, CSP or the real listener table. It joins
     `test:integration`.
8. **Lint.** `**/*.element.ts` and `ui/elements/**` get a browser-globals environment (a glob-scoped
   override decided here, not a path exemption from a rule). `**/*.test.tsx` joins the existing test
   relaxations. No complexity or statement rule is relaxed for elements.
9. **Stories.** Every element's component keeps its `UI/<Component>` stories. Static states must stay
   static: a story that should not be live renders before the element is defined, or the story
   render resets the element's stored state (the spike's `.storybook/render.tsx` fix).
10. **Migration order** (one task each, after launch):
    1. the compare stage (from the spike);
    2. the comparison-source switch (`<shelf-compare-sources>`), which removes the last
       `[data-compare…]` delegation;
    3. the filter and diff-nav filter switch (`<shelf-filter>`);
    4. the click-to-load preview, refresh and notice (`<shelf-preview>`);
    5. copy (`<shelf-copy>`);
    6. collapse-narrow and scroll-active, then the dialog if it keeps per-dialog state.

## Consequences

- **"No UI build step" ends, narrowly.** One rolldown entry for client elements is built by the
  package build and by the dev server. hono/jsx, HTMX and hono/css are unchanged, and pages stay
  server-rendered. `docs/architecture/ui.md`, `tech-stack.md` and AGENTS.md's "Catalog and UI"
  invariant change to say so.
- **Ownership and types.** Each widget's behaviour lives next to its component, typed and linted,
  instead of in a string. The `inits`/`data-ready` bookkeeping shrinks as widgets move.
- **More lines, a little more weight.** Roughly 2.4× the source lines for a migrated widget.
  Minification should recover most of the +0.66 KB gzip measured unminified.
- **Production-build coverage.** The spike showed the dev-server Storybook smoke misses minified-build
  failures. The `storybook-dev` job, or a sibling, must also open the built Storybook for stories
  whose component has an element.
- **A strict script CSP becomes reachable but is not delivered by this ADR.** Two app-wide blockers
  remain: the inline boot script (needs a hash or an external pre-paint file) and hono/css's inline
  `<script>` for fragments without `<Style />` (needs enforcement or a nonce). They are a separate
  task under the security epic (#1650).
- **No change for users or operators.** Same markup, same behaviour, same JS-off fallback.

## Alternatives considered

- **Keep delegated scripts as they are.** No leak exists today, so this is viable. It keeps
  JS-in-strings, untyped and hard to test against real markup, for the widgets with the most state.
- **Shadow DOM components.** They cut elements off from hono/css classes and theme tokens and would
  need a second styling system. Rejected.
- **Lit or another element library.** A dependency and a rendering model for what a 19-line base
  class does. Rejected.
- **A client framework (Preact, Alpine, petite-vue).** It contradicts server-rendered UI and HTMX, adds
  a runtime, and pulls rendering into the client. Rejected.
- **Keep `Function.prototype.toString` delivery for elements.** It is the reason the spike broke twice
  and failed only in a production build. Rejected.

## Plan (each a task issue once accepted; after 1 Jan 2027)

1. The rolldown entry, the asset manifest, the dev-server bundle and Storybook loading, plus the base
   class and lint overrides. The compare stage from #1662 lands with it as the first element.
2. A production-Storybook smoke for element stories.
3. One task per widget in the migration order (decision 10), batched two or three per PR.
4. Under #1650: an external pre-paint script or a hashed boot script, and `<Style />` enforcement
   or a nonce, for a strict script CSP.
