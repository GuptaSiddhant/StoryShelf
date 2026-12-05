import { contentHostSuffix } from "@storyshelf/core/config";
import { BuildModel } from "@storyshelf/core/models";
import { createUrlBuilder, safeImageUrl } from "@storyshelf/core/urls";
import type { FC } from "hono/jsx";
import { DOCS_HOME_URL, reportProblemUrl, whatsNewUrl } from "../docs-urls.ts";
import { packageVersion } from "../package-version.ts";
import { visibleProjects } from "../project-visibility.ts";
import { getStore, testingEnabled } from "../store.ts";
import { Avatar } from "../ui/avatar.tsx";
import { css } from "../ui/css.ts";
import { Dropdown, DropdownDivider, DropdownItem } from "../ui/dropdown.tsx";
import { Icon } from "../ui/icons/icon.tsx";
import { csrfField } from "./csrf-field.tsx";
import { breadcrumbs, projectTabs, type NavConfig, type NavCrumb, type ProjectTab } from "./nav.ts";

/**
 * The top bar (epic #1534): one sticky row (logo, project picker, the project's tabs, System,
 * help, account). Below 880 px the same tab list moves to its own scrolling row, so only one list
 * is ever exposed: it is one element repositioned, never a second copy. The layout switches on
 * width, so 200% zoom at 1280 px gets the narrow layout.
 */
const shellTopbar = css`
  /* shell-topbar */
  position: sticky;
  top: 0;
  z-index: 40;
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr) auto;
  grid-template-areas: "brand picker tabs tools";
  align-items: center;
  column-gap: var(--space-3);
  min-height: var(--topbar-height);
  padding: 0 var(--space-6);
  background: color-mix(in srgb, var(--surface-base) 92%, transparent);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--border);
  .topbar__brand {
    grid-area: brand;
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-touch);
    color: var(--text-primary);
    font-weight: var(--weight-semibold);
    font-size: var(--text-lg);
  }
  .topbar__brand:hover {
    text-decoration: none;
  }
  .topbar__logo {
    width: 28px;
    height: 28px;
    border-radius: var(--radius-sm);
  }
  .topbar__mark {
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: var(--accent-contrast);
  }
  .topbar__pick {
    grid-area: picker;
    min-width: 0;
  }
  .topbar__picker {
    overflow: hidden;
    max-width: 26ch;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .topbar__tabs {
    grid-area: tabs;
    min-width: 0;
  }
  .topbar__tablist {
    display: flex;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    overflow-x: auto;
    list-style: none;
    scrollbar-width: none;
  }
  .topbar__tablist a {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-touch);
    padding: 0 var(--space-3);
    border-bottom: 2px solid transparent;
    color: var(--text-secondary);
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    text-decoration: none;
  }
  .topbar__tablist a:hover {
    color: var(--text-primary);
  }
  .topbar__tablist a:focus-visible {
    /* Drawn inside the link, so the scroll container cannot clip the ring. */
    outline-offset: -3px;
  }
  .topbar__tablist a[aria-current="page"] {
    border-bottom-color: var(--accent);
    color: var(--text-primary);
  }
  .topbar__count {
    padding: 0 var(--space-2);
    border-radius: var(--radius-pill);
    background: var(--accent-subtle);
    color: var(--accent-fg);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
  }
  .topbar__tools {
    grid-area: tools;
    display: flex;
    align-items: center;
    gap: var(--space-1);
  }
  .topbar__system {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-touch);
    padding: 0 var(--space-3);
    color: var(--text-secondary);
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
    text-decoration: none;
  }
  .topbar__system:hover,
  .topbar__system[aria-current="page"] {
    color: var(--text-primary);
  }
  .topbar__logout {
    margin: 0;
  }
  .topbar__phone-only {
    display: none;
  }
  @media (max-width: 880px) {
    & {
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-areas:
        "brand picker tools"
        "tabs tabs tabs";
      padding: 0 var(--space-4);
    }
    & .topbar__name,
    & .topbar__system-label,
    & .topbar__help {
      display: none;
    }
    & .topbar__phone-only {
      display: block;
    }
    & .topbar__tabs {
      margin: 0 calc(var(--space-4) * -1);
      border-top: 1px solid var(--border-subtle);
    }
    & .topbar__tablist {
      padding: 0 var(--space-6) 0 var(--space-4);
      /* A fade at the right edge says the row scrolls. */
      mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent);
    }
  }
`;

/** The ancestors of the current page, a slim row under the bar that scrolls away with the page. */
const crumbsRoot = css`
  /* shell-crumbs */
  padding: var(--space-2) var(--space-6) 0;
  .crumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
    margin: 0 auto;
    padding: 0;
    max-width: 1440px;
    list-style: none;
    color: var(--text-secondary);
    font-size: var(--text-base);
  }
  .crumbs li {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
  }
  .crumbs li::before {
    content: "›";
    color: var(--text-muted);
  }
  .crumbs a {
    overflow: hidden;
    max-width: 28ch;
    color: var(--text-secondary);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .crumbs a:hover {
    color: var(--text-primary);
    text-decoration: none;
  }
  @media (max-width: 880px) {
    & {
      padding: var(--space-2) var(--space-4) 0;
    }
    & .crumbs li:not(:last-child) {
      display: none;
    }
  }
`;

const toastRegion = css`
  /* toast-region */
  position: fixed;
  top: calc(var(--topbar-height) + var(--space-3));
  right: var(--space-4);
  z-index: 80;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  max-width: min(360px, calc(100vw - 2rem));
  pointer-events: none;
  .toast {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-card);
    box-shadow: var(--shadow-3);
    font-size: var(--text-base);
    pointer-events: auto;
    animation: toast-in var(--dur-base) var(--ease);
  }
  .toast svg {
    margin-top: 0;
  }
  .toast[data-tone="success"] svg {
    color: var(--status-approved);
  }
  .toast[data-tone="danger"] svg {
    color: var(--status-rejected);
  }
  .toast[data-tone="warning"] svg {
    color: var(--status-new);
  }
  .toast[data-tone="info"] svg {
    color: var(--accent);
  }
  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(-8px);
    }
  }
`;

interface PickerProject {
  id: string;
  slug: string;
  name: string;
}

async function listProjects(): Promise<PickerProject[]> {
  try {
    const projects = await visibleProjects();
    return projects.map((project) => ({ id: project.id, slug: project.slug, name: project.name }));
  } catch {
    // The picker is a convenience; never fail a page render over it.
    return [];
  }
}

/**
 * Builds waiting for a verdict in the project: one `COUNT(*)` on the builds table per request,
 * never a scan of snapshots. A failure shows no count rather than failing the page.
 */
async function toReviewCount(projectId: string | undefined): Promise<number> {
  if (!projectId) {
    return 0;
  }
  try {
    return await new BuildModel(getStore().db).countAwaitingReview(projectId);
  } catch {
    return 0;
  }
}

/**
 * A native `<details>` menu, so it works without script: "All projects" first, then each project
 * (which opens its Builds, the first tab), then New project.
 */
const ProjectPicker: FC<{ nav?: NavConfig; projects: PickerProject[] }> = ({ nav, projects }) => {
  const { user, config } = getStore();
  const urls = createUrlBuilder("/", contentHostSuffix(config));
  const canCreate = !user || user.role === "admin" || user.role === "member";
  const current = nav?.projectSlug;
  const label = current ? (nav?.projectName ?? current) : "All projects";
  return (
    <span class="topbar__pick">
      <Dropdown
        ariaLabel={`Project: ${label}`}
        label={
          <>
            <Icon name="folder" size="sm" />
            <span class="topbar__picker">{label}</span>
          </>
        }
      >
        <DropdownItem href={urls.projects()} icon="folder" current={!current}>
          All projects
        </DropdownItem>
        {projects.length > 0 ? <DropdownDivider /> : null}
        {projects.map((project) => (
          <DropdownItem
            key={project.slug}
            href={urls.buildsList(project.slug)}
            current={project.slug === current}
          >
            {project.name}
          </DropdownItem>
        ))}
        {canCreate ? (
          <>
            <DropdownDivider />
            <DropdownItem href={urls.projectsNew()} icon="plus">
              New project
            </DropdownItem>
          </>
        ) : null}
      </Dropdown>
    </span>
  );
};

/** The Builds count is read as "Builds, 3 to review"; it is not a live region. */
const ReviewCount: FC<{ n: number }> = ({ n }) => (
  <>
    <span class="topbar__count" aria-hidden="true">
      {n}
    </span>
    <span class="visually-hidden">, {n} to review</span>
  </>
);

/**
 * The project's tabs: one `nav` with links and exactly one `aria-current="page"` (never a
 * tablist). `data-scroll-active` makes the client script scroll the current tab into view.
 */
const ProjectTabs: FC<{ tabs: ProjectTab[] }> = ({ tabs }) => (
  <nav class="topbar__tabs" aria-label="Project" data-topbar-tabs>
    <ul class="topbar__tablist" data-scroll-active>
      {tabs.map((tab) => (
        <li key={tab.key}>
          <a href={tab.href} aria-current={tab.current ? "page" : undefined}>
            {tab.label}
            {tab.toReview ? <ReviewCount n={tab.toReview} /> : null}
          </a>
        </li>
      ))}
    </ul>
  </nav>
);

/** The help entries, shared by the help menu and (on phones) the account menu. */
const HelpItems: FC = () => {
  const version = packageVersion();
  return (
    <>
      <DropdownItem href={DOCS_HOME_URL} icon="book" target="_blank" rel="noopener">
        Documentation
      </DropdownItem>
      <DropdownItem href="/api/v1/docs" icon="code">
        API reference
      </DropdownItem>
      <DropdownItem href="/api/v1/openapi.json" icon="code" target="_blank" rel="noopener">
        OpenAPI spec
      </DropdownItem>
      <DropdownItem icon="terminal" data-shortcuts-open>
        Keyboard shortcuts
      </DropdownItem>
      <DropdownItem href={whatsNewUrl(version)} icon="sparkles" target="_blank" rel="noopener">
        What&apos;s new in {version}
      </DropdownItem>
      <DropdownItem
        href={reportProblemUrl(version)}
        icon="alert-triangle"
        target="_blank"
        rel="noopener noreferrer"
      >
        Report a problem
      </DropdownItem>
    </>
  );
};

const HelpMenu: FC = () => (
  <span class="topbar__help">
    <Dropdown iconOnly align="end" ariaLabel="Help" label={<Icon name="help-circle" />}>
      <HelpItems />
    </Dropdown>
  </span>
);

/** Light, Dark and System; the client script marks the active one. */
const ThemeItems: FC = () => (
  <>
    <DropdownItem icon="sun" data-theme-set="light">
      Light theme
    </DropdownItem>
    <DropdownItem icon="moon" data-theme-set="dark">
      Dark theme
    </DropdownItem>
    <DropdownItem icon="monitor" data-theme-set="system">
      System theme
    </DropdownItem>
  </>
);

/** The menu's first group: the Profile link, or Sign in when sign-in is on and nobody is in. */
const AccountIdentity: FC<{ name?: string | undefined; signInOffered: boolean }> = ({
  name,
  signInOffered,
}) => {
  if (!name && !signInOffered) {
    return null;
  }
  return (
    <>
      {name ? (
        <DropdownItem href="/profile" icon="user">
          Profile ({name})
        </DropdownItem>
      ) : (
        <DropdownItem href="/auth/login" icon="user">
          Sign in
        </DropdownItem>
      )}
      <DropdownDivider />
    </>
  );
};

/**
 * Account: who is signed in, Profile, the theme, Sign out. On phones the help entries move in
 * here. Without sign-in (no auth) it still holds the theme and, on phones, help.
 */
const AccountMenu: FC = () => {
  const { user, authEnabled } = getStore();
  const name = user?.name;
  return (
    <Dropdown
      iconOnly
      align="end"
      ariaLabel={name ? `Account: ${name}` : "Account and theme"}
      label={
        name ? (
          <Avatar name={name} src={safeImageUrl(user?.avatarUrl)} size="sm" />
        ) : (
          <Icon name="user" />
        )
      }
    >
      <AccountIdentity name={name} signInOffered={authEnabled && !user} />
      <ThemeItems />
      <div class="topbar__phone-only">
        <DropdownDivider />
        <HelpItems />
      </div>
      {user ? (
        <>
          <DropdownDivider />
          <form class="topbar__logout" method="post" action="/auth/logout">
            {csrfField()}
            <DropdownItem type="submit" icon="log-out">
              Sign out
            </DropdownItem>
          </form>
        </>
      ) : null}
    </Dropdown>
  );
};

const Brand: FC<{ name: string; logo?: string; href: string }> = ({ name, logo, href }) => {
  const safeLogo = safeImageUrl(logo);
  return (
    <a class="topbar__brand" href={href} title={name} aria-label={`${name}: all projects`}>
      {safeLogo ? (
        <img class="topbar__logo" src={safeLogo} alt="" width="28" height="28" />
      ) : (
        <span class="topbar__mark" aria-hidden="true">
          <Icon name="layers" size="sm" />
        </span>
      )}
      <span class="topbar__name">{name}</span>
    </a>
  );
};

/** Ancestor trail under the bar; the page itself is named by its heading. */
export const Breadcrumbs: FC<{ nav?: NavConfig }> = ({ nav }) => {
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  const crumbs: NavCrumb[] = breadcrumbs(nav, urls);
  if (crumbs.length === 0) {
    return null;
  }
  return (
    <div class={crumbsRoot}>
      <nav aria-label="Breadcrumb">
        <ol class="crumbs">
          {crumbs.map((crumb) => (
            <li key={crumb.href}>
              <a href={crumb.href}>{crumb.label}</a>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
};

/** Top bar: logo, project picker, the project's tabs, System (admins), help and account. */
export const TopBar: FC<{ nav?: NavConfig; name: string; logo?: string }> = async ({
  nav,
  name,
  logo,
}) => {
  const { user, authEnabled, config } = getStore();
  const urls = createUrlBuilder("/", contentHostSuffix(config));
  const slug = nav?.projectSlug;
  // One list per request: it feeds the picker and names the project whose count the tab shows.
  const projects = await listProjects();
  const toReview = await toReviewCount(projects.find((project) => project.slug === slug)?.id);
  const showSystem = !authEnabled || user?.role === "admin";
  return (
    <header class={shellTopbar} role="banner">
      <Brand name={name} logo={logo} href={urls.projects()} />
      <ProjectPicker nav={nav} projects={projects} />
      {slug ? (
        <ProjectTabs tabs={projectTabs(urls, slug, nav, toReview, testingEnabled())} />
      ) : null}
      <div class="topbar__tools">
        {showSystem ? (
          <a
            class="topbar__system"
            href="/admin"
            aria-label="System"
            aria-current={nav?.active === "admin" ? "page" : undefined}
          >
            <Icon name="server" />
            <span class="topbar__system-label">System</span>
          </a>
        ) : null}
        <HelpMenu />
        <AccountMenu />
      </div>
    </header>
  );
};

/** Live region the client script appends toasts to. */
export const ToastRegion: FC = () => {
  return <div class={toastRegion} data-toast-region aria-live="polite" aria-atomic="false" />;
};
