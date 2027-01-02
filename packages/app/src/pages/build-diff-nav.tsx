import type { Build, Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
import type { ListedSnapshot } from "../listed-snapshot.ts";
import { Icon, Segmented } from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import {
  filmToggleInput,
  filmToggleLabel,
  filmstrip,
  filmstripHead,
  filmstripList,
} from "../ui/styles/review-layout.ts";
import { a11yCarrierOf, a11yFindingsOf } from "./a11y-violations.tsx";
import {
  FILMSTRIP_EAGER_ITEMS,
  FilmSection,
  filmSections,
  isMultiBrowser,
  sectionOf,
  type FilmContext,
} from "./build-diff-film.tsx";
import { groupSnapshots, reviewProgress, type SnapshotGroup } from "./build-diff-model.ts";

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/**
 * The list filters purely in CSS off `data-filter`, so it works before the review script runs.
 * Items filter by `data-status`, sections by their flags (a collapsed section has no items). The
 * selected snapshot always stays visible.
 */
const filteredList = css`
  /* filmstrip-filtered */
  ${filmstripList}
  &[data-filter="review"]
    [data-status]:not([data-status="new"]):not([data-status="changed"]):not([aria-current="true"]) {
    display: none;
  }
  &[data-filter="a11y"] [data-snapshot-link]:not([data-a11y]):not([aria-current="true"]) {
    display: none;
  }
  &[data-filter="review"] section:not([data-open]):not(:has([aria-current="true"])),
  &[data-filter="a11y"] section:not([data-a11y]):not(:has([aria-current="true"])),
  &[data-filter="done"] section:not([data-done]):not(:has([aria-current="true"])) {
    display: none;
  }
  &[data-filter="done"]
    [data-status]:not([data-status="approved"]):not([data-status="rejected"]):not(
      [aria-current="true"]
    ) {
    display: none;
  }
`;

/** Snapshot navigator props for the diff review page. */
export interface DiffNavProps {
  project: Project;
  build: Build;
  snapshots: ListedSnapshot[];
  selectedId?: string;
}

/** The skip link past the filmstrip. */
function SkipToComparison(): Rendered {
  return (
    <a class="skip-link" href="#snapshot-heading" data-skip-to-comparison>
      Skip to comparison
    </a>
  );
}

const reviewChip = (pending: number): string => `Needs review ${pending}`;
/** An out-of-band swap of one filter chip's text (`hx-swap-oob` with a selector). */
const chip = (value: string): string => `innerHTML:[data-filter-switch] [data-view-value=${value}]`;
const doneChip = (done: number): string => `Done ${done}`;

/** The filmstrip's filters: needing review, all, done and (when any) a11y findings, with counts. */
function FilterChips(props: {
  groups: SnapshotGroup[];
  progress: ReturnType<typeof reviewProgress>;
  filter: "review" | "all";
}): Rendered {
  const { groups, progress, filter } = props;
  const withA11y = groups.filter(
    (group) => a11yFindingsOf(a11yCarrierOf(group.representative, group.members)).length > 0,
  ).length;
  return (
    <div class={filmstripHead} data-film-head>
      <Segmented
        label="Filter snapshots"
        data-filter-switch
        items={[
          { label: reviewChip(progress.pending), value: "review", active: filter === "review" },
          { label: `All ${groups.length}`, value: "all", active: filter === "all" },
          { label: doneChip(progress.done), value: "done" },
          ...(withA11y > 0 ? [{ label: `A11y ${withA11y}`, value: "a11y" }] : []),
        ]}
      />
    </div>
  );
}

/** The collapsed filmstrip's toggle (phones): "Snapshots · 14 to review". */
function ToggleLabel(props: { pending: number; total: number; oob?: boolean }): Rendered {
  return (
    <label
      for="film-toggle"
      class={filmToggleLabel}
      id="film-toggle-label"
      hx-swap-oob={props.oob ? "true" : undefined}
    >
      <Icon name="chevron-down" size="sm" />
      Snapshots · {props.pending > 0 ? `${props.pending} to review` : `${props.total}`}
    </label>
  );
}

/**
 * The counts a decision changes, out of band: the toggle and the "Needs review" and "Done" chips.
 * The chips are swapped by their text only, so their pressed state and the a11y chip (whose count
 * needs every snapshot's findings, and no decision changes) stay as the page has them.
 */
export function FilmCounters(props: { snapshots: ListedSnapshot[] }): Rendered {
  const progress = reviewProgress(props.snapshots);
  const total = groupSnapshots(props.snapshots).length;
  return (
    <>
      <ToggleLabel pending={progress.pending} total={total} oob />
      <span hx-swap-oob={chip("review")}>{reviewChip(progress.pending)}</span>
      <span hx-swap-oob={chip("done")}>{doneChip(progress.done)}</span>
    </>
  );
}

/**
 * Left filmstrip: filter chips plus a thumbnail per story/mode (browsers share one entry), in one
 * section per component. Past `FILMSTRIP_EAGER_ITEMS` only the selected snapshot's section renders
 * its items; the others load when opened.
 */
export function DiffNav(props: DiffNavProps): Rendered {
  const { project, build, snapshots, selectedId } = props;
  const groups = groupSnapshots(snapshots);
  const sections = filmSections(snapshots);
  const ctx: FilmContext = { project, build, selectedId, multiBrowser: isMultiBrowser(snapshots) };
  const open = groups.length <= FILMSTRIP_EAGER_ITEMS ? null : sectionOf(sections, selectedId);
  const progress = reviewProgress(snapshots);
  const filter = progress.pending > 0 ? "review" : "all";
  return (
    <>
      <SkipToComparison />
      <aside class={filmstrip} id="review-filmstrip" aria-label="Snapshots">
        <h2 class="visually-hidden">Snapshots</h2>
        <input type="checkbox" id="film-toggle" class={filmToggleInput} />
        <ToggleLabel pending={progress.pending} total={groups.length} />
        <FilterChips groups={groups} progress={progress} filter={filter} />
        <div data-diff-nav data-current={selectedId} data-filter={filter} class={filteredList}>
          {sections.map((section): Rendered => (
            <FilmSection
              key={section.title}
              ctx={ctx}
              section={section}
              expanded={open === null || section === open}
            />
          ))}
        </div>
      </aside>
    </>
  );
}
