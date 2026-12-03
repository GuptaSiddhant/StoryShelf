// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import type { FC } from "hono/jsx";
import { onAPhone, pageStory } from "../../.storybook/page.tsx";
import { renderJsx, resolveHtml } from "../../.storybook/render.tsx";
import { renderBuildDiffPage } from "../pages/build-diff.tsx";
import { renderLibraryPage } from "../pages/library.tsx";
import { renderProjectBuildsPage } from "../pages/project-builds.tsx";
import { otherProject, project } from "../stories-fixtures/dataset.ts";
import { reviewData } from "../stories-fixtures/review.ts";
import { Avatar } from "../ui/avatar.tsx";
import { Button, Card, Field, PageHeader, Stat, SubNavLayout, VStack } from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import { Dropdown, DropdownDivider, DropdownItem } from "../ui/dropdown.tsx";
import { Icon } from "../ui/icons/icon.tsx";
import { DocumentLayout } from "./document.tsx";

/**
 * Epic #1534, task 1: the top-navigation shell as stories only. Nothing here is wired into the
 * app. The pages are the real renderers; this file swaps their sidebar and top bar for the
 * proposed one (logo, project picker, one tab row, help, theme, account) so widths, click counts,
 * tab stops and the width won can be measured before the real shell is built. Links are stubs.
 */
const meta: Meta = { title: "Pages/Shell/Top navigation" };
export default meta;

type Tab = "builds" | "library" | "activity" | "settings" | "system" | null;

const bar = css`
  /* topnav */
  position: sticky;
  top: 0;
  z-index: 40;
  background: var(--surface-base);
  border-bottom: 1px solid var(--border);
  .topnav__row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: var(--topbar-height);
    padding: 0 var(--space-6);
  }
  .topnav__logo {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    color: var(--text-primary);
    font-weight: var(--weight-semibold);
  }
  .topnav__tabs {
    display: flex;
    flex: 1;
    gap: var(--space-1);
    min-width: 0;
    margin: 0;
    padding: 0;
    overflow-x: auto;
    list-style: none;
  }
  .topnav__tabs a {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 44px;
    padding: 0 var(--space-3);
    color: var(--text-secondary);
    font-size: var(--text-base);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    border-bottom: 2px solid transparent;
    text-decoration: none;
  }
  .topnav__tabs a[aria-current="page"] {
    color: var(--text-primary);
    border-bottom-color: var(--accent);
  }
  .topnav__count {
    padding: 0 var(--space-2);
    border-radius: var(--radius);
    background: var(--accent-subtle);
    color: var(--accent-fg);
    font-size: var(--text-xs);
  }
  .topnav__right {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    margin-left: auto;
  }
  .topnav__right a {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 44px;
    padding: 0 var(--space-3);
    color: var(--text-secondary);
    text-decoration: none;
  }
  .topnav__right a[aria-current="page"] {
    color: var(--text-primary);
  }
  .topnav__tabsrow {
    display: none;
  }
  @media (max-width: 880px) {
    & .topnav__row {
      padding: 0 var(--space-4);
    }
    & .topnav__tabsrow {
      display: block;
      padding: 0 var(--space-4);
      border-top: 1px solid var(--border-subtle);
    }
    & .topnav__tabsrow .topnav__tabs {
      padding-right: var(--space-6);
      mask-image: linear-gradient(to right, #000 calc(100% - 24px), transparent);
    }
    & .topnav__row > details {
      flex: 0 1 auto;
      min-width: 0;
      max-width: 45vw;
    }
    & .topnav__row > details summary {
      max-width: 100%;
    }
    & .topnav__right {
      flex: none;
    }
    & .topnav__sys-label,
    & .topnav__help {
      display: none;
    }
  }
`;

const tabsDesktop = css`
  /* topnav-desktop-tabs */
  display: contents;
  @media (max-width: 880px) {
    & {
      display: none;
    }
  }
`;

/** The Builds count is read as "Builds, 3 to review"; it is not live. */
const Count: FC<{ n: number }> = ({ n }) => (
  <>
    <span class="topnav__count" aria-hidden="true">
      {n}
    </span>
    <span class="visually-hidden">, {n} to review</span>
  </>
);

const ProjectTabs: FC<{ current: Tab; toReview: number }> = ({ current, toReview }) => {
  const at = (tab: Tab): "page" | undefined => (tab === current ? "page" : undefined);
  return (
    <nav aria-label="Project">
      <ul class="topnav__tabs">
        <li>
          <a href="#builds" aria-current={at("builds")}>
            Builds
            {toReview > 0 ? <Count n={toReview} /> : null}
          </a>
        </li>
        <li>
          <a href="#library" aria-current={at("library")}>
            Library
          </a>
        </li>
        <li>
          <a href="#activity" aria-current={at("activity")}>
            Activity
          </a>
        </li>
        <li>
          <a href="#settings" aria-current={at("settings")}>
            Settings
          </a>
        </li>
      </ul>
    </nav>
  );
};

const Picker: FC<{ name: string }> = ({ name }) => (
  <Dropdown
    ariaLabel={`Project: ${name}`}
    label={
      <>
        <Icon name="folder" size="sm" />
        <span class="truncate">{name}</span>
      </>
    }
  >
    <DropdownItem href="#all" icon="folder">
      All projects
    </DropdownItem>
    <DropdownDivider />
    <DropdownItem href="#p1" current={name === project.name}>
      {project.name}
    </DropdownItem>
    <DropdownItem href="#p2" current={name === otherProject.name}>
      {otherProject.name}
    </DropdownItem>
  </Dropdown>
);

const HelpMenu: FC = () => (
  <span class="topnav__help">
    <Dropdown iconOnly align="end" ariaLabel="Help" label={<Icon name="help-circle" />}>
      <DropdownItem href="#docs">Documentation</DropdownItem>
      <DropdownItem href="#api">API reference</DropdownItem>
      <DropdownItem href="#openapi">OpenAPI spec</DropdownItem>
      <DropdownItem href="#keys">Keyboard shortcuts</DropdownItem>
      <DropdownItem href="#new">What's new</DropdownItem>
      <DropdownItem href="#report">Report a problem</DropdownItem>
    </Dropdown>
  </span>
);

const TopNav: FC<{ current: Tab; projectName: string | null; toReview: number }> = ({
  current,
  projectName,
  toReview,
}) => (
  <header class={bar}>
    <div class="topnav__row">
      <a class="topnav__logo" href="#projects">
        StoryShelf
      </a>
      <Picker name={projectName ?? "All projects"} />
      {projectName ? (
        <div class={tabsDesktop}>
          <ProjectTabs current={current} toReview={toReview} />
        </div>
      ) : null}
      <div class="topnav__right">
        <a href="#system" aria-current={current === "system" ? "page" : undefined}>
          <Icon name="server" />
          <span class="topnav__sys-label">System</span>
        </a>
        <HelpMenu />
        <Dropdown
          iconOnly
          align="end"
          ariaLabel="Account"
          label={<Avatar name="Ada Lovelace" size="sm" />}
        >
          <DropdownItem href="#profile">Profile</DropdownItem>
          <DropdownItem href="#theme">Theme</DropdownItem>
          <DropdownItem href="#signout">Sign out</DropdownItem>
        </Dropdown>
      </div>
    </div>
    {projectName ? (
      <div class="topnav__tabsrow" data-phone-tabs>
        <ProjectTabs current={current} toReview={toReview} />
      </div>
    ) : null}
  </header>
);

interface ShellOptions {
  current: Tab;
  projectName?: string | null;
  toReview?: number;
}

/**
 * The page's own rendering with its sidebar and top bar swapped for the proposed bar: everything
 * from the main column to its end is kept, so the page content is the real one.
 */
async function inTopNav(html: string, options: ShellOptions): Promise<string> {
  const start = html.indexOf('<main id="main-content"');
  const end = html.lastIndexOf("</main>") + "</main>".length;
  const bodyOpen = /<body[^>]*>/u.exec(html);
  if (start === -1 || !bodyOpen) {
    throw new Error("page has no main column to move into the shell");
  }
  const nav = await renderJsx(
    <TopNav
      current={options.current}
      projectName={options.projectName === undefined ? project.name : options.projectName}
      toReview={options.toReview ?? 3}
    />,
  );
  const head = html.slice(0, bodyOpen.index + bodyOpen[0].length);
  return `${head}<a class="skip-link" href="#main-content">Skip to content</a>${nav}${html.slice(start, end)}</body></html>`;
}

const shelled = (render: () => unknown, options: ShellOptions) => async (): Promise<string> => {
  return await inTopNav(await resolveHtml(await render()), options);
};

const SETTINGS_SECTIONS = [
  "General",
  "Links",
  "Capture",
  "Thresholds",
  "Review",
  "Notifications",
  "Git",
  "Members",
  "Tokens",
  "Webhooks",
  "Labels",
  "Insights",
];
const SYSTEM_SECTIONS = [
  "Overview",
  "Server",
  "Capture",
  "Jobs",
  "Storage",
  "Deliveries",
  "People",
  "Git",
  "AI",
];

const sections = (
  names: string[],
  active: string,
): { label: string; href: string; active: boolean }[] =>
  names.map((label) => ({ label, href: `#${label.toLowerCase()}`, active: label === active }));

/** Project settings: the page owns a vertical section list under its header (a select below 880). */
const SettingsStub: FC = () => (
  <>
    <PageHeader title="Settings" description="Thresholds, review and access for this project." />
    <SubNavLayout label="Settings sections" items={sections(SETTINGS_SECTIONS, "Thresholds")}>
      <Card>
        <VStack gap="md">
          <Field label="Pixel threshold" name="pixelThreshold" value="0.1" />
          <Field label="Max diff ratio" name="maxDiffRatio" value="0.001" />
          <div>
            <Button variant="primary">Save</Button>
          </div>
        </VStack>
      </Card>
    </SubNavLayout>
  </>
);

/** System: nine sections in the same list; no project tab is current, the picker stays. */
const SystemStub: FC = () => (
  <>
    <PageHeader title="System" description="Health and configuration of this server." />
    <SubNavLayout label="System sections" items={sections(SYSTEM_SECTIONS, "Overview")}>
      <VStack gap="md">
        <Card>
          <Stat label="Status" value="Healthy" />
        </Card>
        <Card>
          <Stat label="Adapters" value="9" />
        </Card>
      </VStack>
    </SubNavLayout>
  </>
);

const stubPage =
  (body: FC): (() => Promise<string>) =>
  async () => {
    const Body = body;
    return await resolveHtml(
      <DocumentLayout title="Shell story" layout="default" nav={{ active: "settings" }}>
        <Body />
      </DocumentLayout>,
    );
  };

const projectShell = { current: "library" } satisfies ShellOptions;

/** A project page with grid content: the Library, Library tab current. */
export const ProjectLibrary = pageStory(
  shelled(() => renderLibraryPage("design-system"), projectShell),
);
export const ProjectLibraryOnAPhone = onAPhone(ProjectLibrary);

/** The builds table with the Builds count read as "Builds, 3 to review". */
export const ProjectBuilds = pageStory(
  shelled(() => renderProjectBuildsPage("design-system"), { current: "builds" }),
);

/** Project settings with the section list under the page header. */
export const ProjectSettings = pageStory(
  async () => await shelled(() => stubPage(SettingsStub)(), { current: "settings" })(),
);
export const ProjectSettingsOnAPhone = onAPhone(ProjectSettings);

/** System, nine sections: no project tab is current and the picker reads "All projects". */
export const System = pageStory(
  async () =>
    await shelled(() => stubPage(SystemStub)(), { current: "system", projectName: null })(),
);
export const SystemOnAPhone = onAPhone(System);

/** The review page, full width, with the top bar as its only chrome. */
export const Review = pageStory(
  shelled(() => renderBuildDiffPage(reviewData()), { current: "builds" }),
);
export const ReviewOnAPhone = onAPhone(Review);
