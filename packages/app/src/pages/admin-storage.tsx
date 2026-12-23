import type { LastPurge, ProjectRowCounts, ProjectStorageRow } from "@storyshelf/core/models";
import type { PurgePreview } from "@storyshelf/core/retention";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import type { RenderedContent } from "../shell/document.tsx";
import {
  Alert,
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
} from "../ui/components.tsx";
import { renderAdminPage } from "./admin-layout.tsx";
import { formatBytes } from "./insights-model.ts";

const urls = createUrlBuilder("/");

/** One row of the per-project table: recorded content weight and row counts. */
export interface ProjectUsageRowView extends ProjectStorageRow {
  counts: ProjectRowCounts;
}

/** What the Storage tab shows. */
export interface AdminStorageView {
  /** False when the database cannot say what content weighs (no lifecycle capability). */
  measured: boolean;
  totals: {
    bytes: number;
    blobs: number;
    unsized: number;
    builds: number;
    snapshots: number;
    baselines: number;
    deleting: number;
    projects: number;
  };
  projects: {
    total: number;
    rows: ProjectUsageRowView[];
    page: number;
    pageSize: number;
    all: boolean;
  };
  retention: {
    ttlDays: number;
    /** True when `purgeTtlDays` is set, so the timer runs the purge with this window. */
    scheduled: boolean;
    last: LastPurge | null;
    deleting: number;
    /** Why a purge cannot run here; the preview is then not computed. */
    unavailable: string | null;
    next: PurgePreview | null;
  };
}

function TotalsTable(props: {
  view: AdminStorageView;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { totals, measured } = props.view;
  return (
    <Table dense label="Storage totals">
      <table>
        <thead>
          <tr>
            <th>What</th>
            <th>Objects</th>
            <th>Size</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              Published Storybooks <Meta>live shared content</Meta>
            </td>
            <td>{measured ? totals.blobs + totals.unsized : "not measured"}</td>
            <td>{measured ? formatBytes(totals.bytes) : "not measured"}</td>
          </tr>
          <tr>
            <td>Builds</td>
            <td>{totals.builds}</td>
            <td>not measured</td>
          </tr>
          <tr>
            <td>
              Baselines <Meta>screenshot rows</Meta>
            </td>
            <td>{totals.baselines}</td>
            <td>not measured</td>
          </tr>
          <tr>
            <td>
              Snapshots <Meta>screenshot rows</Meta>
            </td>
            <td>{totals.snapshots}</td>
            <td>not measured</td>
          </tr>
        </tbody>
      </table>
    </Table>
  );
}

function TotalsCard(props: {
  view: AdminStorageView;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { unsized } = props.view.totals;
  return (
    <Card>
      <SectionTitle>Totals</SectionTitle>
      <VStack>
        <TotalsTable view={props.view} />
        <Meta>
          Counted: the recorded size of each live published blob, once however many builds share it.
          {unsized > 0 ? ` ${unsized} blob(s) have no recorded size and are left out.` : ""} Not
          counted: screenshots, archives and anything else in the bucket, whose sizes are not
          recorded. Nothing here lists the bucket.
        </Meta>
      </VStack>
    </Card>
  );
}

function ProjectsTable(props: {
  rows: ProjectUsageRowView[];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Table dense label="Storage per project">
      <table>
        <thead>
          <tr>
            <th>Project</th>
            <th>Published size</th>
            <th>Not measured</th>
            <th>Builds</th>
            <th>Baselines</th>
            <th>Snapshots</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr>
              <td>
                <a href={urls.project(row.slug)}>{row.name}</a>
              </td>
              <td>{formatBytes(row.bytes)}</td>
              <td>{row.unsized > 0 ? <Badge tone="warning">{row.unsized}</Badge> : 0}</td>
              <td>{row.counts.builds}</td>
              <td>{row.counts.baselines}</td>
              <td>{row.counts.snapshots}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Table>
  );
}

function Pager(props: {
  page: number;
  pages: number;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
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
            href={urls.admin("storage", { page: String(props.page - 1) })}
          >
            Previous
          </Button>
        ) : null}
        {props.page < props.pages ? (
          <Button
            variant="secondary"
            size="sm"
            href={urls.admin("storage", { page: String(props.page + 1) })}
          >
            Next
          </Button>
        ) : null}
      </HStack>
    </HStack>
  );
}

function ProjectsCard(props: {
  projects: AdminStorageView["projects"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { total, rows, page, pageSize, all } = props.projects;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <Card>
      <SectionTitle>Per project</SectionTitle>
      {total === 0 ? (
        <EmptyState title="No projects yet" description="Usage appears once a project exists." />
      ) : (
        <VStack>
          <ProjectsTable rows={rows} />
          {all ? (
            <Pager page={page} pages={pages} />
          ) : total > rows.length ? (
            <div>
              <Button variant="secondary" size="sm" href={urls.admin("storage", { page: "1" })}>
                Show all {total}
              </Button>
            </div>
          ) : null}
        </VStack>
      )}
    </Card>
  );
}

function RetentionCard(props: {
  retention: AdminStorageView["retention"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { ttlDays, scheduled, last, deleting, unavailable, next } = props.retention;
  return (
    <Card>
      <SectionTitle>Retention</SectionTitle>
      <VStack>
        {unavailable === null && next !== null ? (
          <p>
            The next purge removes <strong>{next.builds}</strong> build(s) older than {ttlDays}{" "}
            day(s) ({next.pending} of them pending), and {next.staleBranches} stale branch(es).{" "}
            <Meta>
              {scheduled
                ? "The scheduled purge uses this window."
                : "No scheduled purge is configured; this is what a manual purge removes by default."}
            </Meta>
          </p>
        ) : (
          <Alert tone="warning" title="Purge is unavailable">
            {unavailable}
          </Alert>
        )}
        <p>
          Last purge:{" "}
          {last === null ? (
            "none recorded"
          ) : (
            <>
              <RelativeTime value={last.at} /> ({last.trigger}), removed {last.removedBuilds}{" "}
              build(s)
            </>
          )}
        </p>
        <p>
          Builds being deleted: {deleting > 0 ? <Badge tone="warning">{deleting}</Badge> : 0}{" "}
          <Meta>a deletion that was claimed and not finished resumes on the next purge</Meta>
        </p>
      </VStack>
    </Card>
  );
}

/** System → Storage: recorded totals, the heaviest projects, and what retention would remove. */
export function renderAdminStoragePage(view: AdminStorageView): RenderedContent {
  return renderAdminPage(
    "storage",
    <VStack gap="lg">
      <TotalsCard view={view} />
      <ProjectsCard projects={view.projects} />
      <RetentionCard retention={view.retention} />
    </VStack>,
    { description: "Storage the database records, per project, and retention. Site admins only." },
  );
}
