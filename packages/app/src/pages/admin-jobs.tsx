import type { CaptureJobKind } from "@storyshelf/core/schema";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import type { RenderedContent } from "../shell/document.tsx";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  Meta,
  RelativeTime,
  SectionTitle,
  Table,
  VStack,
  statusLabel,
} from "../ui/components.tsx";
import { renderAdminPage } from "./admin-layout.tsx";
import type { AdminSection } from "./admin-tabs.ts";

const urls = createUrlBuilder("/");

/** One queue's row: the numbers of `queueStats`, with the age already worked out. */
export interface QueueRowView {
  queue: "main" | "notify";
  queued: number;
  running: number;
  /** Seconds the oldest queued job has waited; null when nothing is queued. */
  oldestAgeSecs: number | null;
  leasesExpired24h: number;
  exhausted24h: number;
}

/** One job that ran out of retries, with its error already redacted. */
export interface ExhaustedRowView {
  id: string;
  project: { name: string; slug: string } | null;
  build: { id: string; href: string } | null;
  kind: CaptureJobKind;
  attempts: number;
  at: string;
  error: string | null;
}

/** What the Jobs tab shows. */
export interface AdminJobsView {
  queues: QueueRowView[];
  /** Seconds a lease lasts; an oldest job older than this is flagged. */
  leaseSecs: number;
  exhausted: {
    total: number;
    rows: ExhaustedRowView[];
    page: number;
    pageSize: number;
    all: boolean;
  };
}

const QUEUE_LABELS: Record<QueueRowView["queue"], { name: string; detail: string }> = {
  main: { name: "Main", detail: "capture and publish" },
  notify: { name: "Notify", detail: "git statuses, chat, email" },
};

/** "45s", "12m", "3h", "2d": how long the oldest job has waited. */
export function ageLabel(secs: number): string {
  if (secs < 60) return `${Math.floor(secs)}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  return secs < 86_400 ? `${Math.floor(secs / 3600)}h` : `${Math.floor(secs / 86_400)}d`;
}

function QueuesTable(props: {
  queues: QueueRowView[];
  leaseSecs: number;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Table dense label="Queues">
      <table>
        <thead>
          <tr>
            <th>Queue</th>
            <th>Queued</th>
            <th>Running</th>
            <th>Oldest queued</th>
            <th>Leases expired (24 h)</th>
            <th>Out of retries (24 h)</th>
          </tr>
        </thead>
        <tbody>
          {props.queues.map((row) => (
            <tr>
              <td>
                {QUEUE_LABELS[row.queue].name} <Meta>{QUEUE_LABELS[row.queue].detail}</Meta>
              </td>
              <td>{row.queued}</td>
              <td>{row.running}</td>
              <td>
                {row.oldestAgeSecs === null ? (
                  "none"
                ) : (
                  <Badge tone={row.oldestAgeSecs > props.leaseSecs ? "warning" : "neutral"}>
                    {ageLabel(row.oldestAgeSecs)}
                  </Badge>
                )}
              </td>
              <td>{row.leasesExpired24h}</td>
              <td>
                {row.exhausted24h > 0 ? (
                  <Badge tone="danger">{row.exhausted24h}</Badge>
                ) : (
                  row.exhausted24h
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Table>
  );
}

function ExhaustedTable(props: {
  rows: ExhaustedRowView[];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Table dense label="Jobs that ran out of retries">
      <table>
        <thead>
          <tr>
            <th>Project</th>
            <th>Build</th>
            <th>Kind</th>
            <th>Attempts</th>
            <th>When</th>
            <th>Last error</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr>
              <td>{row.project?.name ?? "none"}</td>
              <td>{row.build ? <a href={row.build.href}>{row.build.id.slice(-8)}</a> : "none"}</td>
              <td>{statusLabel(row.kind)}</td>
              <td>{row.attempts}</td>
              <td>
                <RelativeTime value={row.at} />
              </td>
              <td class="max-w-cell truncate">{row.error ?? "none"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Table>
  );
}

/** Previous / Next for an admin list; `section` is the tab's own. */
export function Pager(props: {
  page: number;
  pages: number;
  section?: AdminSection;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const section = props.section ?? "jobs";
  return (
    <HStack justify="between">
      <Meta>
        Page {props.page} of {props.pages}
      </Meta>
      <HStack>
        {props.page > 1 ? (
          <Button
            variant="secondary"
            size="sm"
            href={urls.admin(section, { page: String(props.page - 1) })}
          >
            Previous
          </Button>
        ) : null}
        {props.page < props.pages ? (
          <Button
            variant="secondary"
            size="sm"
            href={urls.admin(section, { page: String(props.page + 1) })}
          >
            Next
          </Button>
        ) : null}
      </HStack>
    </HStack>
  );
}

function ExhaustedCard(props: {
  exhausted: AdminJobsView["exhausted"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { total, rows, page, pageSize, all } = props.exhausted;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <Card>
      <SectionTitle>Ran out of retries (24 h)</SectionTitle>
      {total === 0 ? (
        <EmptyState
          title="Nothing ran out of retries"
          description="Every job finished or is still being retried."
        />
      ) : (
        <VStack>
          <ExhaustedTable rows={rows} />
          {all ? (
            <Pager page={page} pages={pages} />
          ) : total > rows.length ? (
            <div>
              <Button variant="secondary" size="sm" href={urls.admin("jobs", { page: "1" })}>
                Show all {total}
              </Button>
            </div>
          ) : null}
        </VStack>
      )}
    </Card>
  );
}

/** System → Jobs: one row per queue, then the jobs that ran out of retries across projects. */
export function renderAdminJobsPage(view: AdminJobsView): RenderedContent {
  return renderAdminPage(
    "jobs",
    <VStack gap="lg">
      <Card>
        <SectionTitle>Queues</SectionTitle>
        <QueuesTable queues={view.queues} leaseSecs={view.leaseSecs} />
      </Card>
      <ExhaustedCard exhausted={view.exhausted} />
    </VStack>,
    { description: "Queue health across projects. Visible to site admins only." },
  );
}
