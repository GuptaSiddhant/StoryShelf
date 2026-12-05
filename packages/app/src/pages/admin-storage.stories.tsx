// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { pageStory } from "../../.storybook/page.tsx";
import { hoursAgo } from "../stories-fixtures/time.ts";
import { renderAdminStoragePage, type AdminStorageView } from "./admin-storage.tsx";

const meta: Meta = { title: "Pages/Admin/Storage" };
export default meta;

const row = (n: number, unsized = 0): AdminStorageView["projects"]["rows"][number] => ({
  projectId: `p${n}`,
  name: `Project ${n}`,
  slug: `project-${n}`,
  bytes: 900_000_000 / n,
  blobs: 120 * n,
  unsized,
  counts: { builds: 40 + n, snapshots: 2_000 + n, baselines: 300 + n },
});

const view = (over: Partial<AdminStorageView> = {}): AdminStorageView => ({
  measured: true,
  totals: {
    bytes: 1_450_000_000,
    blobs: 900,
    unsized: 0,
    builds: 120,
    snapshots: 6_400,
    baselines: 910,
    deleting: 0,
    projects: 3,
  },
  projects: { total: 3, rows: [row(1), row(2), row(3)], page: 1, pageSize: 10, all: false },
  retention: {
    ttlDays: 30,
    scheduled: true,
    last: { at: hoursAgo(5), trigger: "scheduled", removedBuilds: 4 },
    deleting: 0,
    unavailable: null,
    next: { builds: 7, pending: 1, staleBranches: 2 },
  },
  ...over,
});

export const Healthy = pageStory(() => renderAdminStoragePage(view()));

export const NotMeasured = pageStory(() =>
  renderAdminStoragePage(
    view({
      totals: { ...view().totals, unsized: 14 },
      projects: { total: 1, rows: [row(1, 14)], page: 1, pageSize: 10, all: false },
    }),
  ),
);

export const NoCapability = pageStory(() =>
  renderAdminStoragePage(
    view({
      measured: false,
      projects: { total: 0, rows: [], page: 1, pageSize: 10, all: false },
      retention: {
        ttlDays: 30,
        scheduled: false,
        last: null,
        deleting: 2,
        unavailable: "This database cannot yet retain builds safely, so purge is off.",
        next: null,
      },
    }),
  ),
);

export const TopTenWithLink = pageStory(() =>
  renderAdminStoragePage(
    view({
      projects: {
        total: 31,
        rows: Array.from({ length: 10 }, (_, i) => row(i + 1)),
        page: 1,
        pageSize: 10,
        all: false,
      },
    }),
  ),
);

export const AllPaged = pageStory(() =>
  renderAdminStoragePage(
    view({
      projects: {
        total: 31,
        rows: Array.from({ length: 25 }, (_, i) => row(i + 1)),
        page: 1,
        pageSize: 25,
        all: true,
      },
    }),
  ),
);
