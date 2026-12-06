// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { onAPhone, pageStory } from "../../.storybook/page.tsx";
import type { RenderedContent } from "../shell/document.tsx";
import { BUILD_REVIEW, builds, project } from "../stories-fixtures/dataset.ts";
import { renderProjectSettingsPage } from "./project-settings.tsx";
import type { SettingsInsightsData } from "./settings-insights.tsx";

const meta: Meta = { title: "Pages/Settings/Insights" };
export default meta;

const newest = builds.find((item) => item.id === BUILD_REVIEW) ?? builds[0];

const populated: SettingsInsightsData = {
  builds,
  testing: true,
  health: null,
  latest: newest
    ? {
        build: newest,
        timings: { measured: 8, averageMs: 1840, p95Ms: 4200, slowestMs: 6100 },
        a11y: { findings: 7, snapshots: 3, fromBaseline: 2, baselineSnapshots: 1, unavailable: 0 },
      }
    : null,
  storage: { bytes: 4_820_000, blobs: 63, unsized: 0 },
};

const empty: SettingsInsightsData = {
  builds: [],
  testing: true,
  health: null,
  latest: null,
  storage: { bytes: 0, blobs: 0, unsized: 0 },
};

/** The Insights tab of the project settings with the given data. */
const insightsPage = (insights: SettingsInsightsData): RenderedContent =>
  renderProjectSettingsPage({
    project,
    activeTab: "insights",
    insights,
    labelTypes: [],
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
  });

/** Capture reuse, timings and accessibility totals of the newest captured build. */
export const Populated = pageStory(() => insightsPage(populated));

/** A project with no builds yet: no numbers to show. */
export const Empty = pageStory(() => insightsPage(empty), { dataset: "empty" });

/** The tab on a 375px phone: the stat rows wrap and each table scrolls in its own region. */
export const OnAPhone = onAPhone(pageStory(() => insightsPage(populated)));

/** A project with years of builds: the figure is in gigabytes, and some files predate recorded sizes so they are named, not summed. */
export const LargeStorage = pageStory(() =>
  insightsPage({ ...populated, storage: { bytes: 1_240_000_000, blobs: 18_450, unsized: 340 } }),
);
