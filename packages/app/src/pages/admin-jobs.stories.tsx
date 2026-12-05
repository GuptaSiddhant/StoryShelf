// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { pageStory } from "../../.storybook/page.tsx";
import { hoursAgo } from "../stories-fixtures/time.ts";
import {
  renderAdminJobsPage,
  type AdminJobsView,
  type ExhaustedRowView,
  type QueueRowView,
} from "./admin-jobs.tsx";

const meta: Meta = { title: "Pages/Admin/Jobs" };
export default meta;

const main: QueueRowView = {
  queue: "main",
  queued: 1,
  running: 2,
  oldestAgeSecs: 40,
  leasesExpired24h: 0,
  exhausted24h: 0,
};
const notify: QueueRowView = {
  queue: "notify",
  queued: 0,
  running: 0,
  oldestAgeSecs: null,
  leasesExpired24h: 0,
  exhausted24h: 0,
};
const calm = [main, notify];

const failedRow = (n: number): ExhaustedRowView => ({
  id: `01JJOB${n}`,
  project: { name: n % 2 === 0 ? "Design system" : "Marketing site", slug: "demo" },
  build: { id: `01JBUILD000000${n}`, href: "/projects/demo/builds/01JBUILD" },
  kind: n % 3 === 0 ? "publish" : "capture",
  attempts: 3,
  at: hoursAgo(n),
  error: "Navigation timeout of 30000 ms exceeded (https://shelf.example.com/_s/[redacted]/)",
});

const view = (over: Partial<AdminJobsView> = {}): AdminJobsView => ({
  queues: calm,
  leaseSecs: 300,
  exhausted: { total: 0, rows: [], page: 1, pageSize: 10, all: false },
  ...over,
});

export const Healthy = pageStory(() => renderAdminJobsPage(view()));

export const BackedUp = pageStory(() =>
  renderAdminJobsPage(
    view({
      queues: [
        {
          queue: "main",
          queued: 14,
          running: 2,
          oldestAgeSecs: 5400,
          leasesExpired24h: 3,
          exhausted24h: 0,
        },
        notify,
      ],
    }),
  ),
);

export const RanOutOfRetries = pageStory(() =>
  renderAdminJobsPage(
    view({
      queues: [{ ...main, exhausted24h: 12 }, notify],
      exhausted: {
        total: 12,
        rows: Array.from({ length: 10 }, (_, i) => failedRow(i + 1)),
        page: 1,
        pageSize: 10,
        all: false,
      },
    }),
  ),
);

export const AllPaged = pageStory(() =>
  renderAdminJobsPage(
    view({
      exhausted: {
        total: 30,
        rows: Array.from({ length: 5 }, (_, i) => failedRow(i + 1)),
        page: 2,
        pageSize: 25,
        all: true,
      },
    }),
  ),
);
