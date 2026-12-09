import type { FC } from "hono/jsx";
import { css } from "./css.ts";
import { Icon } from "./icons/icon.tsx";
import type { IconName } from "./icons/paths.ts";
const layout = css`
  /* subnav-layout */
  display: grid;
  grid-template-columns: 210px minmax(0, 1fr);
  gap: var(--space-6);
  align-items: start;
  @media (max-width: 880px) {
    & {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-4);
    }
  }
`;

const nav = css`
  /* subnav */
  position: sticky;
  top: calc(var(--topbar-height) + var(--space-4));
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  @media (max-width: 880px) {
    & {
      display: none;
    }
  }
`;

const picker = css`
  /* subnav-select */
  display: none;
  @media (max-width: 880px) {
    & {
      display: block;
    }
  }
`;

const pickerControl = css`
  /* subnav-select-control */
  width: 100%;
  min-height: var(--control-touch);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--surface-card);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--text-base);
  font-weight: var(--weight-medium);
  box-shadow: var(--shadow);
  &:focus-visible {
    border-color: var(--ring);
  }
`;

const link = css`
  /* subnav-link */
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--control-sm);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius);
  color: var(--text-secondary);
  font-size: var(--text-base);
  font-weight: var(--weight-medium);
  text-decoration: none;
  white-space: nowrap;
  transition:
    background var(--dur-fast) var(--ease),
    color var(--dur-fast) var(--ease);
  &:hover {
    background: var(--surface-muted);
    color: var(--text-primary);
    text-decoration: none;
  }
`;

const linkActive = css`
  /* subnav-link-active */
  ${link}
  background: var(--accent-subtle);
  color: var(--accent-fg);
  font-weight: var(--weight-semibold);
  &:hover {
    background: var(--accent-subtle);
    color: var(--accent-fg);
  }
`;

/** One entry in a `SubNavLayout`. */
export interface SubNavItem {
  label: string;
  href: string;
  icon?: IconName;
  active?: boolean;
}

/**
 * Vertical section list beside content. Below 880 px the list gives way to a `<select>` that the
 * shell script (`[data-subnav-select]`) turns into a navigation; only one of the two is exposed at
 * a time (the list is `display: none` there).
 */
export const SubNavLayout: FC<{ items: SubNavItem[]; label: string; children?: unknown }> = ({
  items,
  label,
  children,
}) => {
  return (
    <div class={layout}>
      <nav class={nav} aria-label={label}>
        {items.map((item) => (
          <a
            key={item.href}
            class={item.active ? linkActive : link}
            href={item.href}
            aria-current={item.active ? "page" : undefined}
          >
            {item.icon ? <Icon name={item.icon} /> : null}
            {item.label}
          </a>
        ))}
      </nav>
      <div class={picker}>
        <select class={pickerControl} aria-label={label} data-subnav-select>
          {items.map((item) => (
            <option key={item.href} value={item.href} selected={item.active === true}>
              {item.label}
            </option>
          ))}
        </select>
      </div>
      <div>{children}</div>
    </div>
  );
};

const sidebar = css`
  /* sidebar-layout-nav */
  position: sticky;
  top: calc(var(--topbar-height) + var(--space-4));
  max-height: calc(100vh - var(--topbar-height) - var(--space-8));
  overflow: auto;
  @media (max-width: 880px) {
    & {
      position: static;
      max-height: none;
    }
  }
`;

const sidebarSummary = css`
  /* sidebar-layout-summary */
  display: none;
  min-height: var(--control-touch);
  align-items: center;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-card);
  font-weight: var(--weight-medium);
  cursor: pointer;
  @media (max-width: 880px) {
    & {
      display: flex;
    }
  }
`;

const sidebarBody = css`
  /* sidebar-layout-body */
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  @media (max-width: 880px) {
    & {
      margin-top: var(--space-2);
      max-height: 60vh;
      overflow: auto;
    }
  }
`;

/**
 * Two-column layout like `SubNavLayout`, with free-form sidebar content (a filter box and a long,
 * scrolling list). The sidebar is sticky and scrolls on its own; below 880 px it becomes a
 * `<details>` that the shell script (`[data-collapse-narrow]`) closes, open without JavaScript.
 */
export const SidebarLayout: FC<{ sidebar: unknown; label: string; children?: unknown }> = ({
  sidebar: sidebarContent,
  label,
  children,
}) => {
  return (
    <div class={layout}>
      <details class={sidebar} open data-collapse-narrow>
        <summary class={sidebarSummary}>{label}</summary>
        <div class={sidebarBody}>{sidebarContent}</div>
      </details>
      <div>{children}</div>
    </div>
  );
};
