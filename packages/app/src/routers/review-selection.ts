import { SnapshotModel } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import type { Context } from "hono";
/**
 * The data of the review page's in-place swaps (#1492): a click on a snapshot, and the answer to
 * an approve or reject. A swap renders the selected snapshot's comparison and the filmstrip
 * sections it touched, so it reads the list as a summary (no axe findings) and only those
 * sections' rows in full: its cost follows the selected component, not the build.
 */
import type { ListedSnapshot } from "../listed-snapshot.ts";
import { loadBuildDetails } from "../pages/build-detail.tsx";
import {
  filmSections,
  isMultiBrowser,
  sectionOf,
  sectionSnapshotIds,
  type FilmContext,
  type FilmSectionData,
} from "../pages/build-diff-film.tsx";
import { groupOf } from "../pages/build-diff-model.ts";
import type { ReviewSwapData } from "../pages/build-diff-swap.tsx";
import { selectedSnapshot } from "../pages/build-diff.tsx";
import { getStore } from "../store.ts";
import { loadBaselineView } from "./baseline-guard.ts";
import { loadReviewContext, loadSelectedParts, type BuildDiffView } from "./build-diff-data.ts";

/** A swap's request: the snapshot to show and the one the page showed before it. */
export interface ReviewSelectionView extends BuildDiffView {
  /** The snapshot the page showed (a click) or the one just decided (a verdict). */
  previousId?: string;
  /** Load the build header's details too (a verdict re-renders the header). */
  withDetails?: boolean;
}

/** The summary list with the rows of `sections` read in full, in list order. */
async function hydrate(
  model: SnapshotModel,
  buildId: string,
  summary: ListedSnapshot[],
  sections: readonly (FilmSectionData | undefined)[],
): Promise<ListedSnapshot[]> {
  const full = new Map(
    (await model.listByIds(buildId, sectionSnapshotIds(sections))).map((row) => [row.id, row]),
  );
  return summary.map((row) => full.get(row.id) ?? row);
}

/** The distinct sections, in list order, that hold these snapshots. */
function touchedSections(
  sections: readonly FilmSectionData[],
  ids: readonly (string | undefined)[],
): FilmSectionData[] {
  const touched = new Set(ids.map((id) => sectionOf(sections, id)));
  return sections.filter((section) => touched.has(section));
}

/** The list a swap renders: the summary, with the sections it touches read in full. */
async function selectionRows(
  build: Build,
  view: ReviewSelectionView,
): Promise<{ snapshots: ListedSnapshot[]; touched: FilmSectionData[]; selected?: ListedSnapshot }> {
  const model = new SnapshotModel(getStore().db);
  const summary: ListedSnapshot[] = await model.listByBuildSummary(build.id);
  const shown = selectedSnapshot(summary, view.snapshotId);
  const before = selectedSnapshot(summary, view.previousId);
  const touched = touchedSections(filmSections(summary), [before?.id, shown?.id]);
  const snapshots = await hydrate(model, build.id, summary, touched);
  return { snapshots, touched, selected: selectedSnapshot(snapshots, shown?.id) };
}

/** Everything `renderSelectionSwap` and `renderReviewSwap` need, and nothing more. */
export async function loadReviewSelection(
  c: Context,
  project: Project,
  build: Build,
  view: ReviewSelectionView,
): Promise<ReviewSwapData> {
  const { snapshots, touched, selected } = await selectionRows(build, view);
  const members = selected ? (groupOf(snapshots, selected.id)?.members ?? [selected]) : [];
  const { hasBaseline, drifted } = await loadBaselineView(project, build, members);
  const of = { project, build, snapshots, selected };
  return {
    ...(await loadReviewContext(project, build)),
    ...(of.selected ? await loadSelectedParts(c, { ...of, selected: of.selected }, view) : {}),
    snapshots,
    selectedId: selected?.id,
    hasBaseline,
    drifted,
    touched: touched.map((section) => section.title),
    details: view.withDetails ? await loadBuildDetails(project, build) : undefined,
  };
}

/** The snapshot the page showed before a click: `?snapshot=` of `HX-Current-URL`, if any. */
export function previousSnapshotId(c: Context): string | undefined {
  try {
    return new URL(c.req.header("HX-Current-URL") ?? "").searchParams.get("snapshot") ?? undefined;
  } catch {
    return undefined;
  }
}

/** One filmstrip section, read in full, for opening it in place; null for an unknown title. */
export async function loadFilmSection(
  project: Project,
  build: Build,
  title: string,
): Promise<{ ctx: FilmContext; section: FilmSectionData } | null> {
  const model = new SnapshotModel(getStore().db);
  const summary: ListedSnapshot[] = await model.listByBuildSummary(build.id);
  const found = filmSections(summary).find((section) => section.title === title);
  if (!found) {
    return null;
  }
  const snapshots = await hydrate(model, build.id, summary, [found]);
  const section = filmSections(snapshots).find((item) => item.title === title) ?? found;
  return { ctx: { project, build, multiBrowser: isMultiBrowser(summary) }, section };
}
