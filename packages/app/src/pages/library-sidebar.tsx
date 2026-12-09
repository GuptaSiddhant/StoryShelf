/** The library's component sidebar: filterable rows that jump to a card, each with an open link. */
import type { Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
import { Disclosure, EmptyState, FilterInput, Icon, Meta, VStack } from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import { componentHref } from "./library-grid.tsx";
import {
  anchorIds,
  sidebarSections,
  type LibraryGroup,
  type SidebarSection,
} from "./library-model.ts";

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

const row = css`
  /* library-sidebar-row */
  display: flex;
  align-items: center;
  gap: var(--space-1);
  border-radius: var(--radius);
  &:hover {
    background: var(--surface-muted);
  }
`;

const jump = css`
  /* library-sidebar-jump */
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-width: 0;
  min-height: var(--control-sm);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
  text-decoration: none;
  &:hover {
    text-decoration: none;
  }
  &:focus-visible {
    outline: 2px solid var(--ring);
  }
`;

const rowName = css`
  /* library-sidebar-name */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const open = css`
  /* library-sidebar-open */
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: var(--control-sm);
  min-height: var(--control-sm);
  border-radius: var(--radius);
  color: var(--text-secondary);
  &:hover {
    color: var(--text-primary);
  }
  &:focus-visible {
    outline: 2px solid var(--ring);
  }
`;

/** Filter box and component rows; the sidebar is its own filter scope, apart from the page's. */
export function LibrarySidebar(props: { groups: LibraryGroup[]; project: Project }): Rendered {
  const ids = anchorIds(props.groups);
  return (
    <div data-filter-scope>
      <VStack>
        <FilterInput label="Filter components" placeholder="Filter components…" />
        <nav aria-label="Components">
          <VStack>
            {sidebarSections(props.groups).map((section): Rendered => (
              <SidebarSectionView
                key={section.heading}
                section={section}
                project={props.project}
                ids={ids}
              />
            ))}
          </VStack>
        </nav>
        <div data-filter-empty hidden>
          <EmptyState title="No components match" />
        </div>
      </VStack>
    </div>
  );
}

function SidebarSectionView(props: {
  section: SidebarSection;
  project: Project;
  ids: ReadonlyMap<string, string>;
}): Rendered {
  const { section, project, ids } = props;
  const rows = section.groups.map((group): Rendered => (
    <SidebarRow
      key={group.title}
      group={group}
      project={project}
      id={ids.get(group.title) ?? ""}
      bare={section.groups.length === 1 && group.title === section.heading}
    />
  ));
  if (section.groups.length === 1 && section.groups[0]?.title === section.heading)
    return <>{rows}</>;
  return (
    <div data-filter-group>
      <Disclosure variant="inline" open title={section.heading}>
        {rows}
      </Disclosure>
    </div>
  );
}

function SidebarRow(props: {
  group: LibraryGroup;
  project: Project;
  id: string;
  bare: boolean;
}): Rendered {
  const { group, project } = props;
  const href = componentHref(project, group);
  const label = props.bare ? group.title : group.title.split("/").slice(1).join("/");
  return (
    <div class={row} data-filter-item data-filter-text={group.title}>
      <a class={jump} href={`#${props.id}`} title={group.title}>
        <span class={rowName}>{label}</span>
        <Meta as="span">{group.stories.length}</Meta>
      </a>
      {href ? (
        <a class={open} href={href} aria-label={`Open ${group.title} component page`}>
          <Icon name="arrow-right" size="sm" />
        </a>
      ) : null}
    </div>
  );
}
