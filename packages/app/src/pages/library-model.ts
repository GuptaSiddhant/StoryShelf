import type { CatalogEntry } from "@storyshelf/core/catalog";
import { normalizeImportPath } from "@storyshelf/core/models";
import type { ListedSnapshot } from "../listed-snapshot.ts";

/** Tags Storybook adds on its own; they say nothing about the component. */
const STORYBOOK_TAGS: ReadonlySet<string> = new Set([
  "dev",
  "test",
  "autodocs",
  "play-fn",
  "manifest",
  "attached-mdx",
  "unattached-mdx",
]);

/** The library's unit: every entry that shares a title, grouped like Storybook's sidebar. */
export interface LibraryGroup {
  title: string;
  /** Story file of the first entry that has one; empty when the index names none. */
  importPath: string;
  stories: CatalogEntry[];
  /** Docs entries; the first is the component's docs page. */
  docs: CatalogEntry[];
  /** Tags worth showing, in first-seen order. */
  tags: string[];
}

/** Group catalog entries by title, ordered by title; stories keep index order. */
export function groupLibrary(entries: readonly CatalogEntry[]): LibraryGroup[] {
  const groups = Map.groupBy(entries, (entry) => entry.title);
  return [...groups.entries()]
    .map(([title, group]): LibraryGroup => {
      return {
        title,
        importPath: group.find((entry) => entry.importPath !== "")?.importPath ?? "",
        stories: group.filter((entry) => entry.type === "story"),
        docs: group.filter((entry) => entry.type === "docs"),
        tags: [...new Set(group.flatMap((entry) => entry.tags))].filter(
          (tag) => !STORYBOOK_TAGS.has(tag),
        ),
      };
    })
    .toSorted((a, b) => a.title.localeCompare(b.title));
}

/**
 * Entries rebuilt from a build's snapshots, for a captured build whose Storybook index is gone
 * (statics purged): the pages still list what was captured.
 */
export function entriesFromSnapshots(snapshots: readonly ListedSnapshot[]): CatalogEntry[] {
  const seen = new Map<string, CatalogEntry>();
  for (const snap of snapshots) {
    if (!seen.has(snap.storyId)) {
      seen.set(snap.storyId, {
        id: snap.storyId,
        title: snap.storyTitle || "Untitled",
        name: snap.storyName,
        importPath: snap.storyImportPath ? normalizeImportPath(snap.storyImportPath) : "",
        type: "story",
        tags: [],
      });
    }
  }
  return [...seen.values()];
}

/** Anchor id of a component's section: its title, slugified (`UI/Button` becomes `ui-button`). */
export function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  return slug === "" ? "component" : slug;
}

/** `base`, or `base-2`, `base-3`, … for the first one not in `taken`. */
function uniqueId(base: string, taken: ReadonlySet<string>): string {
  let id = base;
  let n = 1;
  while (taken.has(id)) {
    n += 1;
    id = `${base}-${n}`;
  }
  return id;
}

/** One anchor id per group title, de-duplicated with `-2`, `-3`, … suffixes, in group order. */
export function anchorIds(groups: readonly LibraryGroup[]): Map<string, string> {
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  for (const group of groups) {
    const id = uniqueId(`library-${slugifyTitle(group.title)}`, taken);
    taken.add(id);
    ids.set(group.title, id);
  }
  return ids;
}

/** Sidebar rows under one first path segment of the titles (`A` of `A/B/C`). */
export interface SidebarSection {
  /** First path segment; the heading of the section. */
  heading: string;
  groups: LibraryGroup[];
}

function firstSegment(title: string): string {
  const first = (title.split("/")[0] ?? "").trim();
  return first === "" ? title : first;
}

/** Group library groups under their first title segment, in the order the segments first appear. */
export function sidebarSections(groups: readonly LibraryGroup[]): SidebarSection[] {
  const sections = Map.groupBy(groups, (group) => firstSegment(group.title));
  return [...sections.entries()].map(([heading, members]) => ({ heading, groups: members }));
}

/** A sidebar row's text: the title without its section prefix, or the whole title when nothing is left. */
export function rowLabel(title: string, bare: boolean): string {
  if (bare) return title;
  const rest = title.split("/").slice(1).join("/");
  return rest === "" ? title : rest;
}
