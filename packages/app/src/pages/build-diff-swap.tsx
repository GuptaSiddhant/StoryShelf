/**
 * The review page's in-place answers (#1492). Each swaps `#review-canvas` (the selected snapshot's
 * viewer, comments and action bar) and re-renders, out of band, only the filmstrip sections it
 * touched: the one the page showed and the one it shows now. The filmstrip itself stays in the DOM.
 *
 * - A click (`renderSelectionSwap`) changes nothing else.
 * - An approve or reject (`renderReviewSwap`) also swaps the header and the filmstrip's counts.
 * - Opening a collapsed section (`renderFilmSection`) answers with that section alone.
 *
 * A swap has no `<head>`, so it opens with the stylesheet its markup uses (`<Style />`, which
 * collects the classes): the shell merges the rules the page lacks into its own sheet and drops
 * the block before swapping, rather than appending the whole sheet again on every decision.
 */
import type { HtmlEscapedString } from "hono/utils/html";
import { Style } from "../ui/css.ts";
import {
  FilmSection,
  filmSections,
  isMultiBrowser,
  type FilmContext,
  type FilmSectionData,
} from "./build-diff-film.tsx";
import { DiffHeader } from "./build-diff-header.tsx";
import { reviewProgress } from "./build-diff-model.ts";
import { FilmCounters } from "./build-diff-nav.tsx";
import { ReviewCanvas, selectedSnapshot, type BuildDiffData } from "./build-diff.tsx";

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/** A swap's data: the page's, with the titles of the filmstrip sections it re-renders. */
export interface ReviewSwapData extends BuildDiffData {
  /** Component titles whose sections the swap re-renders, expanded, out of band. */
  touched: string[];
}

/** The canvas of the selected snapshot, and the touched sections out of band. */
function CanvasAndSections(props: { data: ReviewSwapData }): Rendered {
  const { data } = props;
  const { project, build, snapshots } = data;
  const selected = selectedSnapshot(snapshots, data.selectedId);
  const ctx: FilmContext = {
    project,
    build,
    selectedId: selected?.id,
    multiBrowser: isMultiBrowser(snapshots),
  };
  const touched = filmSections(snapshots).filter((section) => data.touched.includes(section.title));
  return (
    <>
      <ReviewCanvas
        {...data}
        selected={selected}
        usage={data.usage ?? []}
        design={data.design ?? []}
      />
      {touched.map((section): Rendered => (
        <FilmSection key={section.title} ctx={ctx} section={section} expanded oob />
      ))}
    </>
  );
}

/** The answer to a click on a snapshot: its canvas, and the filmstrip's active item moved. */
export function renderSelectionSwap(data: ReviewSwapData): Rendered {
  return (
    <>
      <Style />
      <CanvasAndSections data={data} />
    </>
  );
}

/** The answer to an approve or reject: the next snapshot's canvas, the header and the counts. */
export function renderReviewSwap(data: ReviewSwapData): Rendered {
  const { project, build, snapshots } = data;
  return (
    <>
      <Style />
      <CanvasAndSections data={data} />
      <DiffHeader
        project={project}
        build={build}
        snapshots={snapshots}
        pendingCount={reviewProgress(snapshots).pending}
        canReview={data.canReview}
        canManage={data.canManage}
        details={data.details}
        oob
      />
      <FilmCounters snapshots={snapshots} />
    </>
  );
}

/** The answer to opening a collapsed section: the section, expanded, in place of its head. */
export function renderFilmSection(ctx: FilmContext, section: FilmSectionData): Rendered {
  return (
    <>
      <Style />
      <FilmSection ctx={ctx} section={section} expanded />
    </>
  );
}
