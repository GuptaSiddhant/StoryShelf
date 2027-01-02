import type { Build, Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
/**
 * The filmstrip's component sections. A section is the unit the review page swaps: an approve,
 * a reject or a click re-renders only the sections it touched (`hx-swap-oob`), and on a large
 * build every section but the selected one renders collapsed, its snapshots loaded when opened.
 */
import type { ListedSnapshot } from "../listed-snapshot.ts";
import { Icon, Thumbnail } from "../ui/components.tsx";
import {
  filmGroup,
  filmGroupHead,
  filmGroupToggle,
  filmItem,
  filmItemActive,
  filmStatus,
  filmTitle,
  statusDots,
} from "../ui/styles/review-layout.ts";
import { a11yBaselineShaOf, a11yCarrierOf, a11yFindingsOf } from "./a11y-violations.tsx";
import {
  REVIEW_CANVAS_ID,
  diffPercent,
  groupSnapshots,
  isOpenGroup,
  snapshotImageUrl,
  snapshotPageUrl,
  type SnapshotGroup,
} from "./build-diff-model.ts";
import { isMigrated, migrationCompared } from "./environment-change.ts";
import { snapshotState } from "./snapshot-state.ts";

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/** Up to this many filmstrip items, every section renders expanded, as it always did. */
export const FILMSTRIP_EAGER_ITEMS = 150;

/** What every item of the filmstrip shares. */
export interface FilmContext {
  project: Project;
  build: Build;
  selectedId?: string;
  /** Whether the build was captured on more than one browser. */
  multiBrowser: boolean;
}

/** One component's story/mode groups, in list order. */
export interface FilmSectionData {
  title: string;
  list: SnapshotGroup[];
}

/** A stable element id for a component's section (FNV-1a of its title, so any title is safe). */
export function filmGroupId(title: string): string {
  // The 32-bit FNV offset basis and prime.
  let hash = 2_166_136_261;
  for (const char of title) {
    // oxlint-disable-next-line no-bitwise -- FNV-1a
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16_777_619) >>> 0;
  }
  return `film-group-${hash.toString(16)}`;
}

/** Whether the build was captured on more than one browser. */
export function isMultiBrowser(snapshots: readonly Pick<ListedSnapshot, "browser">[]): boolean {
  return new Set(snapshots.map((snap) => snap.browser ?? "chromium")).size > 1;
}

/** Sections per component title, in list order (the model sorts by title). */
export function filmSections(snapshots: ListedSnapshot[]): FilmSectionData[] {
  const byTitle = new Map<string, SnapshotGroup[]>();
  for (const group of groupSnapshots(snapshots)) {
    const title = group.representative.storyTitle;
    const list = byTitle.get(title);
    if (list) {
      list.push(group);
    } else {
      byTitle.set(title, [group]);
    }
  }
  return [...byTitle.entries()].map(([title, list]) => ({ title, list }));
}

/** The section that holds a snapshot. */
export function sectionOf(
  sections: readonly FilmSectionData[],
  snapshotId: string | undefined,
): FilmSectionData | undefined {
  return sections.find((section) =>
    section.list.some((group) => group.members.some((snap) => snap.id === snapshotId)),
  );
}

/** Every snapshot id of some sections: the rows a swap reads in full. */
export function sectionSnapshotIds(sections: readonly (FilmSectionData | undefined)[]): string[] {
  return sections.flatMap((section) =>
    (section?.list ?? []).flatMap((group) => group.members.map((snap) => snap.id)),
  );
}

/** How an item is filtered: `changed` while open, else the status of the snapshot it shows. */
const itemStatus = (group: SnapshotGroup): string =>
  isOpenGroup(group) ? "changed" : group.representative.status;

const a11yCountOf = (group: SnapshotGroup): number =>
  a11yFindingsOf(a11yCarrierOf(group.representative, group.members)).length;

/** Where an item's findings were measured: "(chromium)" with several browsers, or "(baseline abc1234)". */
function a11yOrigin(
  carrier: Pick<ListedSnapshot, "a11yViolations" | "browser">,
  multiBrowser: boolean,
): string {
  const sha = a11yBaselineShaOf(carrier);
  if (sha !== undefined) {
    return ` (baseline ${sha})`;
  }
  return multiBrowser && carrier.browser ? ` (${carrier.browser})` : "";
}

/** The item's label: story name, a mode other than desktop, and how many browsers it covers. */
function itemLabel(group: SnapshotGroup, multiBrowser: boolean): string {
  const mode = group.modeKey === "desktop" ? "" : ` · ${group.modeKey}`;
  const browsers =
    multiBrowser && group.members.length > 1 ? ` · ${group.members.length} browsers` : "";
  return `${group.representative.storyName}${mode}${browsers}`;
}

/** The share of pixels that differ; nothing for a migration whose images were never compared. */
function percentText(snapshot: ListedSnapshot, build: Build): string {
  const uncompared = isMigrated(snapshot, build) && !migrationCompared(snapshot);
  return uncompared ? "" : (diffPercent(snapshot) ?? "");
}

/** One story/mode: a link that swaps the comparison in place (and is a plain link without JS). */
function FilmItem(props: { ctx: FilmContext; group: SnapshotGroup }): Rendered {
  const { project, build, selectedId, multiBrowser } = props.ctx;
  const { group } = props;
  const snap = group.representative;
  const active = group.members.some((member) => member.id === selectedId);
  const url = snapshotPageUrl(project, build, snap.id);
  const state = snapshotState(snap, build);
  const carrier = a11yCarrierOf(snap, group.members);
  const a11yCount = a11yFindingsOf(carrier).length;
  const decided = snap.status === "approved" || snap.status === "rejected";
  return (
    <a
      href={url}
      class={active ? filmItemActive : filmItem}
      data-snapshot-link
      data-snapshot-id={snap.id}
      data-status={itemStatus(group)}
      data-a11y={a11yCount > 0 ? "" : undefined}
      aria-current={active ? "true" : undefined}
      hx-get={url}
      hx-target={`#${REVIEW_CANVAS_ID}`}
      hx-swap="outerHTML"
      hx-push-url="true"
    >
      <Thumbnail src={snapshotImageUrl(project, build, snap, "image")} alt="" placeholder="…" />
      <span class={filmTitle} title={`${snap.storyTitle} / ${snap.storyName}`}>
        {itemLabel(group, multiBrowser)}
      </span>
      <span class={filmStatus}>
        {a11yCount > 0 ? `a11y ${a11yCount}${a11yOrigin(carrier, multiBrowser)} ` : ""}
        {decided ? <Icon name="check" size="sm" /> : null}
        <span class={statusDots[state.tone]} aria-hidden="true" />
        <span class="visually-hidden">{state.label}</span>
        {percentText(snap, build)}
      </span>
    </a>
  );
}

/** A boolean attribute: present (empty) or left out. */
const flag = (on: boolean): string | undefined => (on ? "" : undefined);

/** The section's filter state, so the CSS filters hide a collapsed section as an expanded one. */
function sectionFlags(list: readonly SnapshotGroup[]): Record<string, string | undefined> {
  const statuses = list.map((group) => itemStatus(group));
  return {
    "data-open": flag(statuses.includes("changed")),
    "data-done": flag(statuses.some((status) => status === "approved" || status === "rejected")),
    "data-a11y": flag(list.some((group) => a11yCountOf(group) > 0)),
  };
}

/** A collapsed section's head: a link to its first snapshot that, with HTMX, opens it in place. */
function CollapsedHead(props: { ctx: FilmContext; section: FilmSectionData }): Rendered {
  const { project, build } = props.ctx;
  const { title, list } = props.section;
  const first = list[0]?.representative.id ?? "";
  const load = `/projects/${project.slug}/builds/${build.id}/diff?film=${encodeURIComponent(title)}`;
  return (
    <h3 class={filmGroupHead}>
      <a
        class={filmGroupToggle}
        href={snapshotPageUrl(project, build, first)}
        hx-get={load}
        hx-target={`#${filmGroupId(title)}`}
        hx-swap="outerHTML"
        aria-expanded="false"
        data-film-expand
      >
        <span>{title}</span>
        <span>
          {list.length} <Icon name="chevron-down" size="sm" />
        </span>
      </a>
    </h3>
  );
}

/** One component's section: its head and, when expanded, an item per story/mode. */
export function FilmSection(props: {
  ctx: FilmContext;
  section: FilmSectionData;
  expanded: boolean;
  /** Mark it for an out-of-band swap (the in-place answer to a click, approve or reject). */
  oob?: boolean;
}): Rendered {
  const { ctx, section, expanded } = props;
  return (
    <section
      class={filmGroup}
      id={filmGroupId(section.title)}
      hx-swap-oob={props.oob ? "true" : undefined}
      {...sectionFlags(section.list)}
    >
      {expanded ? (
        <>
          <h3 class={filmGroupHead}>
            <span>{section.title}</span>
            <span>{section.list.length}</span>
          </h3>
          {section.list.map((group): Rendered => (
            <FilmItem key={group.key} ctx={ctx} group={group} />
          ))}
        </>
      ) : (
        <CollapsedHead ctx={ctx} section={section} />
      )}
    </section>
  );
}
