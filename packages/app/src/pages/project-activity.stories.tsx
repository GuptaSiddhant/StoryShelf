// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { onAPhone, pageStory } from "../../.storybook/page.tsx";
import { BUILD_CAPTURING, BUILD_FAILED, builds, project } from "../stories-fixtures/dataset.ts";
import { hoursAgo } from "../stories-fixtures/time.ts";
import type { QueueView } from "./compute-jobs.tsx";
import { renderProjectActivityPage, type ProjectActivityData } from "./project-activity.tsx";

const meta: Meta = { title: "Pages/Activity" };
export default meta;

const queue: QueueView[] = [
  {
    buildId: BUILD_CAPTURING,
    status: "capturing",
    queuedAt: hoursAgo(0.12),
    startedAt: hoursAgo(0.1),
  },
  {
    buildId: BUILD_FAILED,
    status: "failed",
    queuedAt: hoursAgo(20),
    startedAt: hoursAgo(19.9),
    finishedAt: hoursAgo(19.8),
    error: "Capture timed out after 300 s while rendering kit-modal--open",
  },
];

const durations = [41, 44, 39, 52, 47, 61, 58, 49, 45, 72, 66, 54];

const populated: ProjectActivityData = {
  project,
  builds,
  queue,
  canRetry: true,
  trend: {
    points: durations.map((seconds, index) => ({
      buildId: `story-build-${index}`,
      createdAt: hoursAgo(durations.length - index),
      durationMs: seconds * 1000,
    })),
    medianMs: 51_000,
    latestMs: 54_000,
  },
  unstable: [
    {
      storyId: "kit-modal--open",
      title: "Kit/Modal",
      name: "Open",
      importPath: "src/Modal.stories.tsx",
      count: 9,
    },
    {
      storyId: "kit-chart--live",
      title: "Kit/Chart",
      name: "Live",
      importPath: "src/Chart.stories.tsx",
      count: 6,
    },
    { storyId: "kit-toast--shown", title: "Kit/Toast", name: "Shown", importPath: null, count: 3 },
  ],
  coverage: {
    stories: 40,
    uncovered: [
      {
        storyId: "kit-card--new",
        title: "Kit/Card",
        name: "New",
        importPath: "src/Card.stories.tsx",
      },
    ],
    staleBranches: [{ branch: "feat/old-nav", newestAt: hoursAgo(24 * 45), baselines: 12 }],
  },
};

const empty: ProjectActivityData = {
  project,
  builds: [],
  queue: [],
  canRetry: true,
  trend: { points: [], medianMs: null, latestMs: null },
  unstable: [],
  coverage: { stories: 0, uncovered: [], staleBranches: [] },
};

/** The queue and recent builds on top, then capture time, the unstable stories and baseline coverage. */
export const Populated = pageStory(() => renderProjectActivityPage(populated));

/** A project with no builds: every card says what is missing instead of showing zeros. */
export const Empty = pageStory(() => renderProjectActivityPage(empty), { dataset: "empty" });

/** A viewer who may not retry: the same page without the Retry buttons. */
export const CannotRetry = pageStory(() =>
  renderProjectActivityPage({ ...populated, canRetry: false }),
);

/** The page on a 375px phone. */
export const OnAPhone = onAPhone(pageStory(() => renderProjectActivityPage(populated)));
