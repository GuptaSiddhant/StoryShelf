import type { Meta } from "@storybook/html-vite";
import { pageStory } from "../../.storybook/page.tsx";
import { jsxStory } from "../../.storybook/render.tsx";
// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { ListedSnapshot } from "../listed-snapshot.ts";
import { reviewData } from "../stories-fixtures/review.ts";
import { filmSections, isMultiBrowser } from "./build-diff-film.tsx";
import {
  renderFilmSection,
  renderReviewSwap,
  renderSelectionSwap,
  type ReviewSwapData,
} from "./build-diff-swap.tsx";
import { renderBuildDiffPage } from "./build-diff.tsx";

/**
 * The review page's in-place answers (#1492): what a click, an approve and opening a collapsed
 * filmstrip section swap in, each shown as the fragment the server sends. Out-of-band parts
 * (`hx-swap-oob`) render below the canvas here; on the page htmx moves them to their places.
 */
const meta: Meta = { title: "Pages/Review/In-place swaps" };
export default meta;

/** The review data as a swap carries it: the selected snapshot's section re-rendered. */
function swapData(data = reviewData()): ReviewSwapData {
  const sections = filmSections(data.snapshots);
  const selected = sections.find((section) =>
    section.list.some((group) => group.members.some((snap) => snap.id === data.selectedId)),
  );
  return { ...data, touched: selected ? [selected.title] : [] };
}

/** A click on a snapshot: its canvas, and its filmstrip section with the active item moved. */
export const SelectionSwap = jsxStory(() => renderSelectionSwap(swapData()));

/** An approve: the next snapshot's canvas, its section, the header and the counts out of band. */
export const VerdictSwap = jsxStory(() => {
  const data = reviewData();
  const snapshots = data.snapshots.map((snap) =>
    snap.id === data.selectedId
      ? Object.assign(structuredClone(snap), { status: "approved" })
      : snap,
  );
  return renderReviewSwap(swapData({ ...data, snapshots }));
});

/** The build under review copied `times` over, each copy its own component (fixed ids). */
function largeBuild(times: number): ListedSnapshot[] {
  const base = reviewData().snapshots;
  return Array.from({ length: times }, (_unused, copy) =>
    base.map((snap) =>
      copy === 0
        ? snap
        : Object.assign(structuredClone(snap), {
            id: `${snap.id}-${copy}`,
            storyId: `${snap.storyId}-${copy}`,
            storyTitle: `${snap.storyTitle} ${copy}`,
          }),
    ),
  ).flat();
}

/** A large build: only the selected snapshot's section lists its items; the rest open on click. */
export const FilmstripCollapsed = pageStory(() =>
  renderBuildDiffPage(reviewData({ snapshots: largeBuild(30) })),
);

/** A collapsed section, opened: the answer that replaces its head with its items. */
export const FilmstripSectionOpened = jsxStory(() => {
  const data = reviewData();
  const [section] = filmSections(data.snapshots);
  const ctx = { ...data, multiBrowser: isMultiBrowser(data.snapshots), selectedId: undefined };
  return section ? renderFilmSection(ctx, section) : null;
});
