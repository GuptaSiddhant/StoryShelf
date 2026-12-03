// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import type { FC } from "hono/jsx";
import { onAPhone, pageStory } from "../../.storybook/page.tsx";
import { resolveHtml } from "../../.storybook/render.tsx";
import { renderBuildDiffPage } from "../pages/build-diff.tsx";
import { renderLibraryPage } from "../pages/library.tsx";
import { renderProjectBuildsPage } from "../pages/project-builds.tsx";
import { project } from "../stories-fixtures/dataset.ts";
import { reviewData } from "../stories-fixtures/review.ts";
import { Button, Card, Field, PageHeader, Stat, SubNavLayout, VStack } from "../ui/components.tsx";
import { DocumentLayout, type NavConfig } from "./document.tsx";

/**
 * The top-navigation shell (epic #1534) on the real pages: logo, project picker, one tab row,
 * System, help and account. Settings and System bodies are stubs on the existing `SubNavLayout`
 * until the section list lands (#1537); every other page is the real renderer.
 */
const meta: Meta = { title: "Pages/Shell/Top navigation" };
export default meta;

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

const stubPage = (nav: NavConfig, body: FC) => async (): Promise<string> => {
  const Body = body;
  return await resolveHtml(
    <DocumentLayout title="Shell story" layout="default" nav={nav}>
      <Body />
    </DocumentLayout>,
  );
};

const projectNav = { projectSlug: project.slug, projectName: project.name };

/** A project page with grid content: the Library, Library tab current. */
export const ProjectLibrary = pageStory(() => renderLibraryPage("design-system"));
export const ProjectLibraryOnAPhone = onAPhone(ProjectLibrary);

/** The builds table; Builds is current and its count is read as "Builds, N to review". */
export const ProjectBuilds = pageStory(() => renderProjectBuildsPage("design-system"));
export const ProjectBuildsOnAPhone = onAPhone(ProjectBuilds);

/** Project settings with the section list under the page header. */
export const ProjectSettings = pageStory(
  stubPage({ active: "settings", ...projectNav }, SettingsStub),
);
export const ProjectSettingsOnAPhone = onAPhone(ProjectSettings);

/** Activity (the project's jobs): the Activity tab is current, not Settings. */
export const ProjectActivity = pageStory(
  stubPage({ active: "settings", tab: "activity", ...projectNav }, SettingsStub),
);

/** System, nine sections: no project tab is current and the picker reads "All projects". */
export const System = pageStory(stubPage({ active: "admin" }, SystemStub));
export const SystemOnAPhone = onAPhone(System);

/** The review page, full width, with the top bar as its only chrome. */
export const Review = pageStory(() => renderBuildDiffPage(reviewData()));
export const ReviewOnAPhone = onAPhone(Review);
