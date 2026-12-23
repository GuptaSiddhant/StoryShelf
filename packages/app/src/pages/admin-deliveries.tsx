import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import type { RenderedContent } from "../shell/document.tsx";
import {
  Button,
  Card,
  EmptyState,
  Meta,
  RelativeTime,
  SectionTitle,
  Table,
  VStack,
} from "../ui/components.tsx";
import { Pager } from "./admin-jobs.tsx";
import { renderAdminPage } from "./admin-layout.tsx";
import type { IntegrationsView } from "./admin-system-integrations.tsx";
import { IntegrationsCard } from "./admin-system-integrations.tsx";

const urls = createUrlBuilder("/");

/** One failed delivery: a job that ran out of retries or a failed log row, with the error redacted. */
export interface FailedDeliveryView {
  id: string;
  /** "Webhook", "Git link" or the channel's provider name. */
  kind: string;
  project: { name: string; slug: string } | null;
  /** The target's host only; null when the target has none (a chat channel) or is gone. */
  host: string | null;
  at: string;
  /** Attempts used (a notify job); null for a log row. */
  attempts: number | null;
  /** The receiver's HTTP status when it answered. */
  httpStatus: number | null;
  error: string | null;
}

/** What the Deliveries tab shows. */
export interface AdminDeliveriesView {
  failed: {
    total: number;
    rows: FailedDeliveryView[];
    page: number;
    pageSize: number;
    all: boolean;
  };
  integrations: IntegrationsView | undefined;
}

/** "HTTP 502" when the receiver answered, else "5 attempts" for a job, else none. */
function outcomeLabel(row: FailedDeliveryView): string {
  if (row.httpStatus === null) {
    return row.attempts === null ? "none" : `${row.attempts} attempts`;
  }
  return `HTTP ${row.httpStatus}`;
}

function FailedTable(props: {
  rows: FailedDeliveryView[];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Table dense label="Failed deliveries">
      <table>
        <thead>
          <tr>
            <th>Kind</th>
            <th>Project</th>
            <th>Target</th>
            <th>When</th>
            <th>Attempts or status</th>
            <th>Error</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr key={row.id}>
              <td>{row.kind}</td>
              <td>{row.project?.name ?? "none"}</td>
              <td class="mono">{row.host ?? "none"}</td>
              <td>
                <RelativeTime value={row.at} />
              </td>
              <td>{outcomeLabel(row)}</td>
              <td class="max-w-cell truncate">{row.error ?? "none"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Table>
  );
}

function FailedCard(props: {
  failed: AdminDeliveriesView["failed"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { total, rows, page, pageSize, all } = props.failed;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <Card>
      <SectionTitle>Failed deliveries (7 days)</SectionTitle>
      <Meta>
        Chat, email and push channels that ran out of retries, and webhooks and git links whose send
        failed. This page only reports; it never sends again.
      </Meta>
      {total === 0 ? (
        <EmptyState
          title="No failed deliveries"
          description="Every notification in the last 7 days was delivered or is still being retried."
        />
      ) : (
        <VStack>
          <FailedTable rows={rows} />
          {all ? (
            <Pager page={page} pages={pages} section="deliveries" />
          ) : total > rows.length ? (
            <div>
              <Button variant="secondary" size="sm" href={urls.admin("deliveries", { page: "1" })}>
                Show all {total}
              </Button>
            </div>
          ) : null}
        </VStack>
      )}
    </Card>
  );
}

/** System → Deliveries: failed deliveries across projects, then every integration's standing. */
export function renderAdminDeliveriesPage(view: AdminDeliveriesView): RenderedContent {
  const { integrations } = view;
  return renderAdminPage(
    "deliveries",
    <VStack gap="lg">
      <FailedCard failed={view.failed} />
      {integrations && integrations.statuses.length > 0 ? (
        <div id="integrations">
          <IntegrationsCard view={integrations} />
        </div>
      ) : null}
    </VStack>,
    { description: "Failed notifications and integrations. Visible to site admins only." },
  );
}
