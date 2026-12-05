// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { onAPhone, pageStory } from "../../.storybook/page.tsx";
import type { RenderedContent } from "../shell/document.tsx";
import { project } from "../stories-fixtures/dataset.ts";
import { renderProjectSettingsPage, type ProjectSettingsData } from "./project-settings.tsx";
import type { SettingsTab } from "./settings-tabs.ts";

const meta: Meta = { title: "Pages/Settings/Sections" };
export default meta;

/** The settings page on one tab; the Insights tab has its own stories. */
const tabPage = (tab: SettingsTab, changes: Partial<ProjectSettingsData> = {}): RenderedContent =>
  renderProjectSettingsPage({
    project,
    activeTab: tab,
    labelTypes: [
      { id: "lbl1", projectId: project.id, key: "branch", name: "Branch", linkTemplate: null },
      {
        id: "lbl2",
        projectId: project.id,
        key: "jira",
        name: "Jira",
        linkTemplate: "https://jira.example.com/browse/{value}",
      },
    ] as ProjectSettingsData["labelTypes"],
    links: [],
    linkCandidates: [],
    design: { files: [], components: [], providers: [] },
    tokens: [],
    members: [],
    groupMappings: [],
    webhooks: [],
    notificationChannels: [],
    notifyProviders: [],
    mySubscription: null,
    isAdmin: true,
    ...changes,
  });

/** General: name, repository, default branch and public branch regex, the package links and the danger zone. */
export const General = pageStory(() => tabPage("general", { canDeleteProject: true }));

/** Capture & tests: thresholds, browsers, the test switches and design links. */
export const CaptureAndTests = pageStory(() => tabPage("capture"));

/** Capture & tests on a hosting-only server: only the design links remain. */
export const CaptureHostingOnly = pageStory(() => tabPage("capture"), {
  store: { testing: false },
});

/** Review & notifications: the review switch and approvals, component owners and notifications. */
export const ReviewAndNotifications = pageStory(() => tabPage("review"));

/** Labels: the label types of the project, with their link templates. */
export const Labels = pageStory(() => tabPage("labels"));

/** Access: members, API tokens and webhooks. */
export const Access = pageStory(() => tabPage("access"));

/** A member who is not an admin sees every section but cannot save. */
export const NotAdmin = pageStory(() => tabPage("capture", { isAdmin: false }));

/** The section list on a 375px phone: a select names the current section; the page does not scroll sideways. */
export const OnAPhone = onAPhone(pageStory(() => tabPage("access")));
