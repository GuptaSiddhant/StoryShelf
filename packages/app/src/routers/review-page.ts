/**
 * `GET /projects/:slug/builds/:buildId/diff` (class `both`) answers in one of three modes (#1492).
 * Both partials need HTMX. Anything else (a reload, a deep link, a click without JavaScript, or
 * htmx restoring history it did not keep) gets the whole page on the same snapshot:
 *
 * - `selection`: HTMX targets `#review-canvas` (a filmstrip item, previous or next). The answer
 *   is the snapshot's canvas plus the filmstrip sections it touched, out of band.
 * - `film`: HTMX opens a collapsed filmstrip section (`?film=<component title>`). The answer is
 *   that section, expanded.
 * - `full`: the page.
 */
import type { Build, Project } from "@storyshelf/core/schema";
import type { Context } from "hono";
import { REVIEW_CANVAS_ID } from "../pages/build-diff-model.ts";
import { renderFilmSection, renderSelectionSwap } from "../pages/build-diff-swap.tsx";
import { renderBuildDiffPage } from "../pages/build-diff.tsx";
import { loadBuildDiffData } from "./build-diff-data.ts";
import { returnPathOf } from "./design.handlers.ts";
import { isHxRequest } from "./htmx.ts";
import { loadFilmSection, loadReviewSelection, previousSnapshotId } from "./review-selection.ts";

/** How the review page answers a request. */
export type ReviewAnswerMode = "full" | "selection" | "film";

/** The mode a request asks for; see the module comment. */
export function reviewAnswerMode(c: Context): ReviewAnswerMode {
  if (!isHxRequest(c) || c.req.header("HX-History-Restore-Request") === "true") {
    return "full";
  }
  if (c.req.query("film") !== undefined) {
    return "film";
  }
  return c.req.header("HX-Target") === REVIEW_CANVAS_ID ? "selection" : "full";
}

/** Answer the review page of `build` in the mode the request asks for. */
export async function answerReviewPage(
  c: Context,
  project: Project,
  build: Build,
): Promise<Response> {
  // One URL, three answers: a cache must never hand a partial to a reload, or the page to a swap.
  c.header("Vary", "HX-Request, HX-Target, HX-History-Restore-Request");
  const mode = reviewAnswerMode(c);
  if (mode === "film") {
    const found = await loadFilmSection(project, build, c.req.query("film") ?? "");
    return found ? c.html(renderFilmSection(found.ctx, found.section)) : c.notFound();
  }
  const view = { snapshotId: c.req.query("snapshot"), returnPath: returnPathOf(c) };
  if (mode === "selection") {
    const previousId = previousSnapshotId(c);
    return c.html(
      renderSelectionSwap(await loadReviewSelection(c, project, build, { ...view, previousId })),
    );
  }
  return c.html(renderBuildDiffPage(await loadBuildDiffData(c, project, build, view)));
}
