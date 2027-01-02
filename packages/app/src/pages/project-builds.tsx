import { contentHostSuffix } from "@storyshelf/core/config";
import { BuildModel, migratedCounts } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import { createUrlBuilder } from "@storyshelf/core/urls";
import { visibleProjects } from "../project-visibility.ts";
import { canManageJobs } from "../routers/settings-insights.ts";
import { DocumentLayout, type RenderedContent } from "../shell/document.tsx";
import { getStore, testingEnabled } from "../store.ts";
import {
  Badge,
  Button,
  CheckField,
  EmptyState,
  HStack,
  PageHeader,
  Segmented,
  SelectField,
  VStack,
  statusLabel,
  Form,
} from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import { GetStarted } from "./get-started.tsx";
import { CancelOlderBuilds, olderUnfinishedCount } from "./project-builds-cancel.tsx";
import { BuildsTable } from "./project-builds-table.tsx";
import { loadSkipSources } from "./skipped-source.ts";

const STATUSES = [
  "reviewing",
  "approved",
  "rejected",
  "failed",
  "cancelled",
  "pending",
  "skipped",
] as const;

/** Current list filters (from the query string). */
interface BuildFilters {
  status?: string;
  branch?: string;
  /** `"1"` shows skipped builds (hidden by default, ADR 0044). */
  skipped?: string;
}

const showsSkipped = (filters: BuildFilters): boolean => filters.skipped === "1";

function listHref(base: string, filters: BuildFilters): string {
  const params = new URLSearchParams();
  if (filters.status) {
    params.set("status", filters.status);
  }
  if (filters.branch) {
    params.set("branch", filters.branch);
  }
  if (showsSkipped(filters)) {
    params.set("skipped", "1");
  }
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}

function matches(build: Build, filters: BuildFilters): boolean {
  return (
    (showsSkipped(filters) || build.status !== "skipped") &&
    (!filters.status || build.status === filters.status) &&
    (!filters.branch || build.gitBranch === filters.branch)
  );
}

const wideOnly = css`
  /* builds-filter-wide */
  @media (max-width: 480px) {
    & {
      display: none;
    }
  }
`;

const phoneOnly = css`
  /* builds-filter-phone */
  display: none;
  @media (max-width: 480px) {
    & {
      display: block;
    }
  }
`;

/** Branch select that submits on change and keeps the status filter. */
function BranchFilter(props: {
  base: string;
  filters: BuildFilters;
  branches: string[];
  skippedTotal: number;
  /** The status choices, as a select: the phone's stand-in for the segmented chips. */
  statuses: { value: string; label: string }[];
}): ReturnType<typeof SelectField> {
  const { base, filters, branches, skippedTotal, statuses } = props;
  return (
    <Form
      method="get"
      action={base}
      hx-get={base}
      hx-trigger="change"
      hx-target="body"
      hx-push-url="true"
    >
      <div class={phoneOnly}>
        <SelectField
          label="Status"
          name="status"
          layout="inline"
          value={filters.status ?? ""}
          options={statuses}
        />
      </div>
      {skippedTotal > 0 ? (
        <CheckField
          label={`Show skipped (${skippedTotal})`}
          name="skipped"
          value="1"
          checked={showsSkipped(filters)}
        />
      ) : null}
      <SelectField
        label="Branch"
        name="branch"
        layout="inline"
        value={filters.branch ?? ""}
        options={[
          { value: "", label: "All branches" },
          ...branches.map((branch) => ({ value: branch, label: branch })),
        ]}
      />
    </Form>
  );
}

/** The status choices with their counts: "All" first, then each status that has builds (or is selected). */
function statusItems(
  inBranch: Build[],
  filters: BuildFilters,
): { label: string; value: string; status: string | undefined }[] {
  const count = (status: string): number =>
    inBranch.filter((build) => build.status === status).length;
  return [
    { label: `All ${inBranch.length}`, value: "", status: undefined },
    ...STATUSES.filter(
      (status) =>
        (status !== "skipped" || showsSkipped(filters)) &&
        (count(status) > 0 || filters.status === status),
    ).map((status) => ({
      label: `${statusLabel(status)} ${count(status)}`,
      value: status,
      status,
    })),
  ];
}

/** Status chips (with counts) plus a branch select that applies instantly. */
function BuildsToolbar(props: {
  project: Project;
  all: Build[];
  filters: BuildFilters;
}): ReturnType<typeof HStack> {
  const { project, all, filters } = props;
  const base = createUrlBuilder("/", contentHostSuffix(getStore().config)).buildsList(project.slug);
  const skippedTotal = all.filter((build) => build.status === "skipped").length;
  const visible = all.filter((build) => showsSkipped(filters) || build.status !== "skipped");
  // Keep the selected branch in the list even when only skipped builds were on it.
  const branches = [
    ...new Set([
      ...visible.map((build) => build.gitBranch),
      ...(filters.branch ? [filters.branch] : []),
    ]),
  ].toSorted();
  const inBranch = visible.filter((build) => !filters.branch || build.gitBranch === filters.branch);
  const items = statusItems(inBranch, filters);
  return (
    <HStack justify="between">
      <div class={wideOnly}>
        <Segmented
          label="Filter by status"
          items={items.map((item) => ({
            label: item.label,
            value: item.value,
            href: listHref(base, { ...filters, status: item.status }),
            active: (filters.status ?? "") === item.value,
          }))}
        />
      </div>
      <BranchFilter
        base={base}
        filters={filters}
        branches={branches}
        skippedTotal={skippedTotal}
        statuses={items.map((item) => ({ value: item.value, label: item.label }))}
      />
    </HStack>
  );
}

/** The empty state for a project whose every build was skipped (hidden by default). */
function AllSkipped(props: {
  project: Project;
  query: BuildFilters;
  total: number;
}): ReturnType<typeof EmptyState> {
  const { project, query, total } = props;
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  return (
    <EmptyState
      title="Every build here was skipped"
      description={`No story changed in any of the ${total} builds, so none was captured. Show skipped to see them.`}
      action={
        <Button
          variant="secondary"
          href={listHref(urls.buildsList(project.slug), { ...query, skipped: "1" })}
        >
          Show skipped
        </Button>
      }
    />
  );
}

/** The empty state of a filtered or brand-new list. */
function NoBuilds(props: { project: Project; filtered: boolean }): ReturnType<typeof EmptyState> {
  const { project, filtered } = props;
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  return (
    <EmptyState
      title="No builds"
      description={
        filtered
          ? "No builds match the current filter."
          : "Upload your first build with the CLI. Builds appear here once uploaded."
      }
      action={
        filtered ? (
          <Button variant="secondary" href={urls.buildsList(project.slug)}>
            Clear filters
          </Button>
        ) : null
      }
    />
  );
}

/** The build table, or an empty state that explains whether a filter or skipping hides builds. */
function BuildsList(props: {
  project: Project;
  all: Build[];
  builds: Build[];
  sources: Awaited<ReturnType<typeof loadSkipSources>>;
  migrated: ReadonlyMap<string, number>;
  query: BuildFilters;
  origin: string | undefined;
}): ReturnType<typeof EmptyState> | ReturnType<typeof BuildsTable> {
  const { project, all, builds, sources, migrated, query } = props;
  if (builds.length > 0) {
    return <BuildsTable project={project} builds={builds} sources={sources} migrated={migrated} />;
  }
  if (all.length === 0) {
    return <GetStarted project={project} origin={props.origin} />;
  }
  const skippedTotal = all.filter((build) => build.status === "skipped").length;
  if (skippedTotal > 0 && skippedTotal === all.length && !showsSkipped(query)) {
    return <AllSkipped project={project} query={query} total={skippedTotal} />;
  }
  return <NoBuilds project={project} filtered={Boolean(query.status ?? query.branch)} />;
}

/** Hiding skipped builds also drops a `status=skipped` filter, which would match nothing. */
function effectiveFilters(raw: BuildFilters): BuildFilters {
  return raw.status === "skipped" && !showsSkipped(raw) ? { ...raw, status: undefined } : raw;
}

/** The bulk-cancel button, or nothing when testing is off, the viewer may not cancel, or no build is older. */
async function cancelActionOf(
  project: Project,
  all: Build[],
): Promise<ReturnType<typeof CancelOlderBuilds> | undefined> {
  const count =
    testingEnabled() && (await canManageJobs(project.id)) ? olderUnfinishedCount(all) : 0;
  if (count === 0) return undefined;
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  return <CancelOlderBuilds action={urls.buildsCancel(project.slug)} count={count} />;
}

/** Environment migrations per build; none without capture. */
async function migrationsOf(builds: Build[]): Promise<ReadonlyMap<string, number>> {
  return testingEnabled() ? await migratedCounts(getStore().db, builds) : new Map<string, number>();
}

/** Project builds page: filterable build history for one project. */
export async function renderProjectBuildsPage(
  slug: string,
  rawQuery: BuildFilters = {},
): Promise<RenderedContent | null> {
  const query = effectiveFilters(rawQuery);
  const projects = await visibleProjects();
  const project = projects.find((item) => item.slug === slug);
  if (!project) {
    return null;
  }
  const all = await new BuildModel(getStore().db).list(project.id);
  const builds = all.filter((build) => matches(build, query));
  const sources = await loadSkipSources(builds);
  const cancelAction = await cancelActionOf(project, all);

  return (
    <DocumentLayout
      title={`Builds · ${project.name}`}
      nav={{ active: "builds", projectSlug: project.slug, projectName: project.name }}
    >
      <PageHeader
        title="Builds"
        actions={cancelAction}
        description={
          <>
            {project.gitRepository ? `${project.gitRepository} · ` : ""}default branch{" "}
            <Badge tone="neutral">{project.gitDefaultBranch}</Badge>
          </>
        }
      />
      <VStack>
        <BuildsToolbar project={project} all={all} filters={query} />
        <BuildsList
          project={project}
          all={all}
          builds={builds}
          sources={sources}
          migrated={await migrationsOf(builds)}
          query={query}
          origin={await getStore().publicOrigin?.url()}
        />
      </VStack>
    </DocumentLayout>
  );
}
