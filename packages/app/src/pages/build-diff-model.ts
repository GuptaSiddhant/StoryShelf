import type { Build, Project } from "@storyshelf/core/schema";
import type { ListedSnapshot } from "../listed-snapshot.ts";
import type { DesignItem } from "./design-links.tsx";

/** How far a build's review has progressed, counted per story/mode (not per browser). */
export interface ReviewProgress {
  /** Groups a human has to decide on (any open or decided member). */
  reviewable: number;
  /** Reviewable groups with no open member left. */
  done: number;
  /** Groups still waiting for a decision. */
  pending: number;
}

const OPEN = new Set(["new", "changed"]);
const DECIDED = new Set(["approved", "rejected"]);

/**
 * One story in one mode, with its snapshot on every engine. Approval is shared:
 * a single decision covers all members.
 */
export interface SnapshotGroup {
  /** Stable identity (story + mode). */
  key: string;
  storyId: string;
  /** The mode key (`viewportName`). */
  modeKey: string;
  /** Member snapshots, chromium first, then by engine name. */
  members: ListedSnapshot[];
  /** The primary engine's snapshot (chromium when present). */
  primary: ListedSnapshot;
  /** Snapshot the filmstrip links to: first open member, else the first member. */
  representative: ListedSnapshot;
}

const browserOf = (snap: Pick<ListedSnapshot, "browser">): string => snap.browser ?? "chromium";

function memberOrder(a: ListedSnapshot, b: ListedSnapshot): number {
  const left = browserOf(a);
  const right = browserOf(b);
  if (left === right) return 0;
  if (left === "chromium") return -1;
  if (right === "chromium") return 1;
  return left < right ? -1 : 1;
}

/**
 * Groups already computed per list. One answer of the review page groups the same list from the
 * header, the filmstrip, the counts and the action bar; on a large build each pass costs
 * milliseconds, so the result is kept for as long as the list lives. A list is never changed
 * after it is loaded, and the groups are only read.
 */
const grouped = new WeakMap<readonly ListedSnapshot[], SnapshotGroup[]>();

/** Group snapshots by story and mode; groups are ordered by component title, then first appearance. */
export function groupSnapshots(snapshots: ListedSnapshot[]): SnapshotGroup[] {
  const known = grouped.get(snapshots);
  if (known) {
    return known;
  }
  const groups = computeGroups(snapshots);
  grouped.set(snapshots, groups);
  return groups;
}

function computeGroups(snapshots: ListedSnapshot[]): SnapshotGroup[] {
  const groups = new Map<string, ListedSnapshot[]>();
  for (const snap of snapshots) {
    const key = `${snap.storyId}\u0000${snap.viewportName}`;
    groups.set(key, [...(groups.get(key) ?? []), snap]);
  }
  const entries = [...groups.entries()].toSorted(([, left], [, right]) =>
    (left[0]?.storyTitle ?? "").localeCompare(right[0]?.storyTitle ?? ""),
  );
  return entries.flatMap(([key, list]): SnapshotGroup[] => {
    const members = list.toSorted(memberOrder);
    const [primary] = members;
    if (!primary) return [];
    return [
      {
        key,
        storyId: primary.storyId,
        modeKey: primary.viewportName,
        members,
        primary,
        representative: members.find((snap) => OPEN.has(snap.status)) ?? primary,
      },
    ];
  });
}

/** Whether a group still has a snapshot waiting for a decision. */
export function isOpenGroup(group: SnapshotGroup): boolean {
  return group.members.some((snap) => OPEN.has(snap.status));
}

/** Count review progress per group; groups of unchanged snapshots need no decision. */
export function reviewProgress(snapshots: ListedSnapshot[]): ReviewProgress {
  const groups = groupSnapshots(snapshots);
  const pending = groups.filter((group) => isOpenGroup(group)).length;
  const done = groups.filter(
    (group) => !isOpenGroup(group) && group.members.some((snap) => DECIDED.has(snap.status)),
  ).length;
  return { reviewable: pending + done, done, pending };
}

/** Position of the selected group plus its neighbours in list order. */
export interface Neighbours {
  /** 1-based group position, or 0 when nothing is selected. */
  position: number;
  /** Number of groups. */
  total: number;
  prev: ListedSnapshot | null;
  next: ListedSnapshot | null;
}

/** Previous/next group (as its representative snapshot) around the selected snapshot. */
export function neighbours(snapshots: ListedSnapshot[], selectedId?: string): Neighbours {
  const groups = groupSnapshots(snapshots);
  const index = groups.findIndex((group) => group.members.some((snap) => snap.id === selectedId));
  if (index === -1) {
    return { position: 0, total: groups.length, prev: null, next: null };
  }
  return {
    position: index + 1,
    total: groups.length,
    prev: groups[index - 1]?.representative ?? null,
    next: groups[index + 1]?.representative ?? null,
  };
}

/** The group a snapshot belongs to. */
export function groupOf(
  snapshots: ListedSnapshot[],
  snapshotId: string,
): SnapshotGroup | undefined {
  return groupSnapshots(snapshots).find((group) =>
    group.members.some((snap) => snap.id === snapshotId),
  );
}

/** Diff size as a percentage string ("3.1%"), or null when not computed. */
export function diffPercent(snapshot: Pick<ListedSnapshot, "diffRatio">): string | null {
  return snapshot.diffRatio === null || snapshot.diffRatio === undefined
    ? null
    : `${(snapshot.diffRatio * 100).toFixed(1)}%`;
}

/** Review-page URL for one snapshot. */
export function snapshotPageUrl(project: Project, build: Build, snapshotId: string): string {
  return `/projects/${project.slug}/builds/${build.id}/diff?snapshot=${snapshotId}`;
}

/** The id the review forms swap in place: the viewer, comments and action bar of one snapshot. */
export const REVIEW_CANVAS_ID = "review-canvas";

/** API URL of a snapshot image (`image`), its diff overlay, or its baseline. */
export function snapshotImageUrl(
  project: Project,
  build: Build,
  snapshot: ListedSnapshot,
  kind: "image" | "diff" | "baseline",
): string {
  return `/api/v1/projects/${project.slug}/builds/${build.id}/snapshots/${snapshot.id}/${kind}`;
}

/** Mode and engine of a snapshot for labels: `dark`, `dark · firefox` (chromium is implicit). */
export function snapshotVariant(snap: Pick<ListedSnapshot, "viewportName" | "browser">): string {
  const browser = snap.browser ?? "chromium";
  return browser === "chromium" ? snap.viewportName : `${snap.viewportName} · ${browser}`;
}

/** A cached design render the review stage can compare the screenshot with. */
export interface DesignSource {
  /** Stage key: `design` for a lone render, `design-<n>` when the component links several. */
  value: string;
  /** Source switch label. */
  label: string;
  /** API URL of the cached render. */
  src: string;
  name: string | null;
  providerName: string;
}

/**
 * The design links of a component that have a cached render, as comparison sources.
 * A link without a render is not offered (the design strip still lists it).
 */
export function designSources(items: readonly DesignItem[]): DesignSource[] {
  const rendered = items.flatMap((item) =>
    item.renderUrl === null ? [] : [{ item, src: item.renderUrl }],
  );
  const several = rendered.length > 1;
  return rendered.map(({ item, src }, index) => ({
    value: several ? `design-${index + 1}` : "design",
    label: several ? `${item.providerName} ${index + 1}` : "Design",
    src,
    name: item.name,
    providerName: item.providerName,
  }));
}
