import { contentHostSuffix } from "@storyshelf/core/config";
import { CommentModel, SnapshotModel } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import type { Context } from "hono";
import { loadInsightPanel } from "../insights/panel.ts";
/**
 * The data of a build's review page (`/projects/:slug/builds/:buildId/diff`). The full page
 * (`ui.ts`) loads it all here; the in-place swaps (a click, an approve or reject) load only what
 * they render (`review-selection.ts`), sharing the selected snapshot's part with the page.
 */
import type { ListedSnapshot } from "../listed-snapshot.ts";
import { loadBuildDetails } from "../pages/build-detail.tsx";
import { selectedSnapshot, type BuildDiffData } from "../pages/build-diff.tsx";
import { getStore } from "../store.ts";
import { loadBaselineView } from "./baseline-guard.ts";
import { loadBaselineReference, loadDefaultComparison } from "./baseline-reference.ts";
import { isBuildAuthor } from "./comment-triage.ts";
import { designUrlsFor, loadDesignResolutions, loadReviewDesign } from "./design.handlers.ts";
import { loadEarlierVerdict } from "./earlier-verdict.ts";
import { linkedUsageFor } from "./links.handlers.ts";
import { readPngSize } from "./png-size.ts";
import { namesOf, reviewCapabilities } from "./review-section.handlers.ts";

/** Which snapshot to show, and the page path a design link returns to. */
export interface BuildDiffView {
  snapshotId?: string;
  returnPath: string;
}

/** Everything `renderBuildDiffPage` needs for one build and snapshot. */
export async function loadBuildDiffData(
  c: Context,
  project: Project,
  build: Build,
  view: BuildDiffView,
): Promise<BuildDiffData> {
  const snapshots = await new SnapshotModel(getStore().db).listByBuild(build.id);
  const { hasBaseline, drifted } = await loadBaselineView(project, build, snapshots);
  const selected = selectedSnapshot(snapshots, view.snapshotId);
  return {
    ...(await loadReviewContext(project, build)),
    ...(selected ? await loadSelectedParts(c, { project, build, snapshots, selected }, view) : {}),
    snapshots,
    selectedId: view.snapshotId,
    hasBaseline,
    drifted,
    insight: await loadInsightPanel(project, build),
    details: await loadBuildDetails(project, build),
  };
}

/** The build-wide part every answer renders: who may do what, and the build's comments. */
export async function loadReviewContext(
  project: Project,
  build: Build,
): Promise<
  Pick<
    BuildDiffData,
    | "project"
    | "build"
    | "comments"
    | "names"
    | "canReview"
    | "canComment"
    | "canTriage"
    | "canManage"
    | "publishedBaseDomain"
  >
> {
  const { db, config } = getStore();
  const comments = await new CommentModel(db).listByBuild(build.id);
  const capabilities = await reviewCapabilities(project);
  return {
    project,
    build,
    comments,
    names: await namesOf(comments.flatMap((item) => [item.userId, item.resolvedBy])),
    canReview: capabilities.canVerdict,
    canComment: capabilities.canComment,
    canTriage: capabilities.canComment || isBuildAuthor(build),
    canManage: capabilities.canComment,
    publishedBaseDomain: contentHostSuffix(config),
  };
}

/** The selected snapshot, in its build's list. */
export interface SelectedOf {
  project: Project;
  build: Build;
  /** The build's snapshots; a summary list (no axe findings) is enough. */
  snapshots: readonly Pick<ListedSnapshot, "storyImportPath" | "designUrl">[];
  selected: ListedSnapshot;
}

/**
 * What only the selected snapshot needs: its references, design, usage and image size. Design
 * links resolve per story file, so only the snapshots of the selected one's file are read.
 */
export async function loadSelectedParts(
  c: Context,
  of: SelectedOf,
  view: BuildDiffView,
): Promise<
  Pick<
    BuildDiffData,
    "earlier" | "reference" | "defaultComparison" | "design" | "usage" | "currentSize"
  >
> {
  const { project, build, selected } = of;
  const sameFile = of.snapshots.filter((snap) => snap.storyImportPath === selected.storyImportPath);
  const resolutions = await loadDesignResolutions(project, sameFile);
  return {
    earlier: await loadEarlierVerdict(getStore().db, project, build, selected),
    reference: await loadBaselineReference(project, build, selected),
    defaultComparison: await loadDefaultComparison(project, build, selected),
    design: await loadReviewDesign(
      project,
      selected,
      designUrlsFor(resolutions, selected),
      view.returnPath,
    ).catch(() => []),
    usage: await linkedUsageFor(c, project, build.id, selected.storyImportPath ?? null).catch(
      () => [],
    ),
    currentSize: await readPngSize(selected.screenshotPath),
  };
}
