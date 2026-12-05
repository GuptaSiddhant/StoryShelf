// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { pageStory } from "../../.storybook/page.tsx";
import { integrationStatuses } from "../stories-fixtures/admin-system.ts";
import { hoursAgo } from "../stories-fixtures/time.ts";
import {
  renderAdminDeliveriesPage,
  type AdminDeliveriesView,
  type FailedDeliveryView,
} from "./admin-deliveries.tsx";

const meta: Meta = { title: "Pages/Admin/Deliveries" };
export default meta;

const row = (n: number): FailedDeliveryView => ({
  id: `01JDELIVERY00000${n}`,
  kind: n % 3 === 0 ? "Email" : n % 2 === 0 ? "Git link" : "Webhook",
  project: { name: n % 2 === 0 ? "Design system" : "Marketing site", slug: "demo" },
  host: n % 3 === 0 ? null : "hooks.example.com",
  at: hoursAgo(n),
  attempts: n % 3 === 0 ? 5 : null,
  httpStatus: n % 3 === 0 ? null : 502,
  error:
    n % 3 === 0
      ? "connect ECONNREFUSED smtp.example.com:587"
      : "HTTP 502 from https://hooks.example.com",
});

const view = (over: Partial<AdminDeliveriesView["failed"]> = {}): AdminDeliveriesView => ({
  failed: { total: 0, rows: [], page: 1, pageSize: 10, all: false, ...over },
  integrations: { statuses: integrationStatuses, channels: [] },
});

export const NoFailures = pageStory(() => renderAdminDeliveriesPage(view()));

export const TopTen = pageStory(() =>
  renderAdminDeliveriesPage(
    view({ total: 31, rows: Array.from({ length: 10 }, (_, i) => row(i + 1)) }),
  ),
);

export const AllPaged = pageStory(() =>
  renderAdminDeliveriesPage(
    view({
      total: 31,
      rows: Array.from({ length: 6 }, (_, i) => row(i + 1)),
      page: 2,
      pageSize: 25,
      all: true,
    }),
  ),
);
