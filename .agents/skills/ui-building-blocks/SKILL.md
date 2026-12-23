---
name: ui-building-blocks
description: Build or migrate server-rendered UI with strict facade components and colocated hono/css styles; use when adding UI variants, touching pages under packages/app/src/pages, styling components under packages/app/src/ui, or reviewing UI consistency
license: MIT
metadata:
  audience: maintainers
  scope: packages/app/src/ui, packages/app/src/shell, packages/app/src/pages
---

# UI Building Blocks — Facade Components + Colocated hono/css

Pages compose; families own their styles. No raw classes, no inline styles, no
direct family imports in `pages/`. `app/src/ui/consistency.test.ts` enforces
this — keep it green and lower its per-file style ceilings as you migrate.

## The contract

- **Pages** (`pages/*.tsx`) may import UI only from the facade
  (`../ui/components.tsx`: `Button`, `Tabs`, `Badge`, `Alert`, `EmptyState`,
  `Stat`, `Field`, `TextareaField`, `SelectField`, `CheckField`, `Card`,
  `CardSection`, `PageHeader`, `SectionTitle`, `Meta`, `HStack`, `VStack`,
  `Icon`, `Avatar`, `Kbd`, `Segmented`, `SubNavLayout`, `Table`,
  `Thumbnail`, `Dropdown`, `Progress`, `CompareStage`, `CodeBlock`,
  `FilterInput`, `RelativeTime`) and the shell (`../shell/document.tsx`: `DocumentLayout`;
  `../shell/csrf-field.tsx`: `csrfField`; `../shell/inline-script.tsx`: `InlineScript`; no other `shell/` module), plus shared cross-page style objects
  (`../ui/styles/review.ts`: snapshot cards, comment threads;
  `../ui/styles/review-layout.ts`: review workspace layout) and
  `../ui/css.ts` (page-local one-off styles only — last resort after
  facade, utilities, and restructuring).
  Never import a family module (`buttons.tsx`, `feedback.tsx`, …) directly.
- **Shared cross-page patterns are the one colocation exception.**
  `snapshot-card` (build detail + library) and `comment` (build detail +
  diff thread) are used by two pages each — they live once as labeled
  hono/css objects in `ui/styles/review.ts`; the review workspace's
  header/filmstrip/action bar live in `ui/styles/review-layout.ts`. Import
  by class object (never by string name). Single-page patterns colocate in
  their file. The ratchet allows `styles/review(-[a-z]+)?.ts`.
- **No raw classes in pages:** `class="btn…"`, `class="tabs…"`,
  `tabs__link`, hand-rolled `page-header`/`card`/`empty` markup are banned —
  use the facade component with `variant`/`size`/`tone` props instead.
- **No `style="…"` in pages.** If a layout recurs, compose `HStack` / `VStack`
  or add a block component to the facade; one-off spacing is a design smell,
  not an exception.
- **Stack layout uses `HStack` / `VStack`, never utility divs or inline
  flex.** `HStack` (gap sm/md/lg, align center/start/end/baseline,
  justify start/center/end/between, wrap) and `VStack` (gap, align)
  render plain divs with token-map values (props select from finite maps —
  same trust as static CSS). Margins belong to flow context (`mt-1`/`mb-1`
  wrappers), never to the stack. There is exactly one row primitive;
  `TableActions` was folded into `HStack` and must not be reintroduced.
- **Sanctioned utilities** (the only raw classes allowed in `pages/`):
  spacing (`mt-1`, `mb-1`, `max-w-form`, `max-w-prose`, `max-w-cell`,
  `min-w-0`), grids (`grid`, `grid--2/3`, `nowrap` on `td`), text (`muted`,
  `mono`, `truncate`, `visually-hidden` for screen-reader-only labels).
  Tables go through `<Table>` (`table-wrap` and `login` are ratchet-banned).
  Everything else must be a facade component.
- **Page-local one-offs** (landing hero, truncate widths beyond
  `max-w-cell`) use `css` from `../ui/css.ts` with a label comment.
  If a pattern appears twice, promote it to the facade instead.
- **No documented exceptions.** The ratchet bans component classes,
  non-facade UI imports, and every inline `style="..."` in `pages/` with
  zero ceiling — the former root-hero exception was removed once the hero
  moved to page-local hono/css.
- **Inline/table/card actions use `size="sm"`** (32px). `md` (40px) is for
  standalone forms and page-header primary actions only.

## Summaries, dialogs and options (ADR 0012, decision 10)

- A settings or admin page lists what is configured with `SummaryList` (name, state badge, short
  details, Edit/Remove) and an Add action; it never renders a multi-input form inline.
  `consistency.test.ts` refuses one, bar its shrinking `INLINE_FORM_ALLOWANCE`: lower or delete an
  entry when you move a form, never raise it.
- **Dialog or page.** Short one-step forms open in a `Dialog`; long forms and flows that leave the
  app stay on their page with a Back link. Every opener is a `DialogLink` (a real `href` plus
  `hx-get`), so it works without JavaScript and from a pasted URL. The server answers an HTMX
  request with the fragment and a plain one with the full page; saving sends `HX-Trigger:
closeDialog` (plus a refresh) or `HX-Redirect`; 400/409/422 re-render inside the dialog.
- **Options.** A form whose fields depend on a choice uses `OptionFields` (segmented or cards, up to
  six options) and reads it with `parseOptionFields`, which validates the selected option only and
  refuses another option's fields. Hidden groups are disabled by the shell script.

## Icons, tokens, and the shell

- **Type and weight come from tokens.** `font-size` is always `var(--text-xs|sm|base|lg|xl|2xl)` and
  `font-weight` `var(--weight-normal|medium|semibold|bold)`; no rem/px/em literals and no 650.
  A section heading inside a card is `SectionTitle`, never a level-2 `PageHeader`. Text in a status
  colour uses `--status-*-fg`, never the raw status colour; no hex in styles outside `theme.ts` and
  `styles/tokens.ts` (use `--accent-contrast` or `--status-rejected-contrast`). `consistency.test.ts` enforces all of it.
- **Capitalisation.** Sentence case for buttons, tabs, titles, badges and filters; product names
  keep their capital ("View in Library", "Open in Figma", "View Storybook"). Never print a raw enum
  (status, verdict, role, kind, provider, log level): pass it through `statusLabel()`.
- **Row actions and Add.** A row action is `Button size="sm"`, `secondary` for the neutral action and
  `danger-secondary` for the destructive one, side by side in an `HStack`, never a bare link and
  never stacked; solid `danger` stays for the confirm step and "Delete project". The Add of a list
  is a `secondary` sm in the section's title row (`SectionTitle actions`) once the list has rows; the
  `primary` Add lives in its `EmptyState`, so a page has at most one primary. A submit is primary md
  without an icon; a plus icon only on a button that opens a form. Every `<button>` draws in the body
  font (the reset sets `font-family: inherit` on form controls; the Storybook smoke script fails otherwise).
- **Absent values, dates and line breaks.** A value that is not there is `<Absent />` (a dash for
  sight, "none" for a screen reader; `Stat` takes `value={null}`), never a typed "-", "–" or "—"; a
  number with no value is `valueWithUnit(value, unit)` ("not set"), never a placeholder with its
  unit. Every timestamp is the `Time` or `RelativeTime` facade (relative in lists, strips and comment
  heads; absolute only where the date is the content, as an expiry), never `.slice()` or
  `toISOString()` on an ISO string. `RelativeTime` is one tab stop so the exact time reaches a keyboard.
  JSX drops a line break in text: put `{" "}` where a line ends before `<code>`, `<a>`, `<strong>` or
  `<em>` (`consistency.test.ts` enforces all three).

- **Icons are sprite-backed.** Add the SVG body to `ui/icons/paths.ts`
  (24×24, stroke-based, inherits `currentColor`); `IconName` and the sprite
  update automatically. Render with `<Icon name="…" />` (decorative by
  default, pass `label` when it is the only content). The sprite is served
  at `/assets/icons-<hash>.svg` (immutable, ETag/304) — URLs come from
  `asset-manifest.ts`; never hand-write them.
- **Colors come from tokens, never literals.** Brand accent/status colors
  are customer-configurable, so derive tints with the shared tokens
  (`--accent-subtle`, `--accent-wash`, `--accent-border`, `--accent-fg`,
  `--status-*-bg|-border|-fg`) and use `--text-secondary` (not
  `--text-muted`, which is for decoration/placeholders) for small text.
  `styles.test.ts` enforces WCAG AA for the default themes.
- **Breadcrumbs belong to the shell, not `PageHeader`.** Pass `nav.trail`
  (`{ label, href? }[]`) to `DocumentLayout`, ending with the current
  page. The top bar renders `[project picker] › ancestors…` and _drops_ the
  current page — its heading names it, so never show a title in both places
  (on phones only the parent shows, as `‹ Parent`, and the project picker shrinks to its icon, keeping its chevron when there are several projects). Account and theme live in the top bar's account menu.
- **Chrome lives in `shell/`** (`topbar`, `bare`, boot and
  client scripts, `document.tsx`, `csrf-field.tsx`), not in `ui/`: `ui/` is presentational and
  never imports `store.ts`, `routers/`, `middleware/`, `pages/` or core models (the consistency
  test fails if it does). A component that needs a URL or a token takes it as a prop. `DocumentLayout` takes `layout="default" | "wide" |
"bare"` (`bare` = sign-in/invite, no app chrome).
- **Review comparison:** swipe has a draggable `[data-compare-knob]` (pointer events + capture) mirrored into the `[data-compare-swipe]` range; zoom levels live in `ZOOMS` (`review-script.ts`) and `compare-stage.tsx` — keep them in sync, and keep zoomed images `image-rendering: pixelated`.
- **The client script runs once per document.** HTMX `body` swaps re-execute
  inline scripts, so `shell/client-script.ts` guards on `window.__ssInit`:
  bind `document` listeners once (look elements up lazily), and put
  per-render wiring in `inits`. Never add `document.addEventListener` at
  the top level of a re-executed script.
- **Scripts carry the request's nonce** (#1679). A page's inline script is `<InlineScript source={…} />`,
  never a raw `<script>`, an `on*=` handler, `hx-on`, a `js:` value or an `hx-trigger` filter (`[…]`):
  the policy refuses them. A handler is a delegated listener in the client script. In a swapped answer
  only scripts with that answer's nonce survive (`shell/swap-scripts.ts`). A block that polls while its
  disclosure is open uses `data-poll-while-open`.
- **Toasts come from the server.** On a successful mutation call
  `flash(c, "Saved")` (`routers/flash.ts`; `flashHx` for `/api/v1` routes so
  JSON clients get no cookie) _before_ the redirect/response — never on
  validation failure. It sets a 60 s `storyshelf_flash` cookie that the
  shell script shows as a toast and clears, so it works for HTMX redirects,
  in-place swaps, and plain form posts. `data-toast`/`data-toast-tone` on a
  form is the _optimistic_ client variant, used only by review actions where
  an instant message matters more than server confirmation.
- **Forms.** Use `Field`/`TextareaField`/`SelectField`/`CheckField`,
  `FormActions` for the button row, `hx-confirm` (HTMX) or `data-confirm`
  (plain post) on destructive actions. Validation failures return the
  re-rendered page with status 400/409/422: the shell swaps these (HTMX
  normally ignores 4xx) and adopts the response's collected stylesheet, so
  new classes on the error page are styled. Every tab must render
  `formState.globalError`, or its errors are invisible.

## Styling with hono/css (via `ui/css.ts`, never `hono/css` directly)

`ui/css.ts` owns the single custom context (`<style id="storyshelf-css">`,
mounted in `DocumentLayout` right after the token `<style>` tag) with
`classNameSlug` producing readable `ss-<label>-<hash>` names.

- **One labeled template per variant.** Start each `css` template with a
  label comment (`/* btn-primary */`); it becomes the class-name prefix.
- **Compose via `${base}` extension, never `cx` for variants.** `cx`
  merges styles into a new _unlabeled_ `css-<hash>` class and silently
  drops readability. Reserve `cx` for conditional plain strings only.
- **`&` nesting for pseudo-states** (`&:hover`, `&:disabled`) at the end of
  the template (native nesting; valid in all supported browsers).
- **Static values only.** Never interpolate runtime data — brand tokens
  stay CSS vars in the global token stylesheet. Interpolated values are
  raw CSS sinks (see hono css-helper security notes).
- **Thin wrappers, not re-exports.** `ui/css.ts` wraps `createCssContext`
  with publicly nameable types because `tsc` rejects direct re-exports
  under `declaration: true` (TS4023). Keep the wrappers; don't "simplify"
  them back to `export { css } from "hono/css"` (loses labels + breaks `tsc`).

## Stories: a new component or variant ships with one

The app has its own Storybook (`packages/app/.storybook/`). Add `<name>.stories.tsx` beside the
component (a family module in `ui/`, or the page in `pages/`):

```tsx
// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX
import type { Meta } from "@storybook/html-vite";
import { jsxStory } from "../../.storybook/render.tsx";
import { Badge, HStack } from "./components.tsx";

const meta: Meta = { title: "UI/Badge" };
export default meta;

export const Tones = jsxStory(() => (
  <HStack>
    <Badge tone="danger">Failed</Badge>
  </HStack>
));
```

- One story per variant or state (empty, populated, error, permission-denied, testing off); no
  clicking through. Compose the shared components, never `style="..."` (the consistency ratchet
  covers stories too).
- Pages use `pageStory(() => renderXPage(...), { dataset, store })` over the seeded in-memory
  database in `src/stories-fixtures/`; add rows there (typed with the real schema interfaces, fixed
  ids, times via `hoursAgo()`), never `Date.now()` or randomness.
- A view a script changes (the review comparison stage: mode, zoom, flip) is shown as a fixed state,
  one story each: `jsxStory(factory, { stage: { view: "swipe" } })` or
  `pageStory(render, { stage: { zoom: "200" } })` (`.storybook/stage-state.ts` sets the state on the
  rendered HTML; the component itself still renders its default). Give the component one
  `interactive: true` story that runs the shell's own boot and client scripts for that story only
  (`.storybook/review-client.ts`); never load them globally in `preview.ts`, or every other story
  stops being a fixed, capturable state.
- A page that cannot render in the browser needs a story-only stand-in in `.storybook/shims/` and
  an alias in `.storybook/main.ts`, never an `if` in production code.
- `nub run storybook` (from the repo root) to look at it; `nub run build-storybook` (from `packages/app`) must pass.

## Gotchas this repo already hit

- **Never render CSS as a JSX text child** (`<style>{cssString}</style>`).
  Hono escapes text children (`"` → `&quot;`, `>` → `&gt;`), silently
  killing font stacks and every `[attr="…"]` selector. Global CSS goes
  through `dangerouslySetInnerHTML`; component CSS through hono/css `raw()`.
- **HTMX swaps discard `<head>`.** Mutations return full documents with
  `hx-target="body"`, so a class _first introduced by swapped content_
  relies on hono/css's fallback append-script. The component set is nearly
  identical across states, so this is safe — but verify with the
  `storyshelf-css` collection test in `shell/document.test.ts` when adding a
  conditionally-rendered variant.
- **No string surgery on rendered HTML.** The tokens-tab secret banner used
  `html.replace('<nav class="tabs"', …)` and broke the moment tabs were
  migrated. Pass data through `formState`/props instead.

## Verification (in order)

1. `nubx tsc --noEmit -p tsconfig.json` (from `packages/app/`)
2. `nub run lint` (from `packages/app/`)
3. `nub run test` — includes `ui/consistency.test.ts` (ratchet) and
   `shell/document.test.ts` (unescaped stylesheet + style collection)
4. `nub run build`
5. `nub run build-storybook` (from `packages/app/`) and open the story in light and dark.
6. Run the app against seeded data and look at it (light + dark, 375px and
   desktop). Optionally audit with axe-core — the redesign shipped with zero
   violations across the main pages in both themes.
7. `nub run screenshots` (repo root; `screenshots:app` / `screenshots:og` for
   one half) when docs screenshots (light + dark, in `apps/website/src/assets/screenshots`) need refreshing; eyeball the PNGs before
   committing
