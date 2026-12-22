// oxlint-disable typescript/promise-function-async -- Hono JSX may return Promise<HtmlEscapedString>
import { contentHostSuffix, hostingModeOf } from "@storyshelf/core/config";
import { BuildModel, ProjectModel, SnapshotModel } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import { loadHealthPanel, type HealthPanelData } from "../insights/health-panel.ts";
import { DocumentLayout, type RenderedContent } from "../shell/document.tsx";
import { InlineScript } from "../shell/inline-script.tsx";
import { catalogOf, getStore, testingEnabled } from "../store.ts";
import {
  Button,
  EmptyState,
  FilterInput,
  HStack,
  Meta,
  PageHeader,
  SelectField,
  SidebarLayout,
  statusLabel,
  statusTone,
  Badge,
  RelativeTime,
  Form,
} from "../ui/components.tsx";
import { ProjectDesignLinks } from "./design-links.tsx";
import { GetStarted } from "./get-started.tsx";
import { HealthSlot } from "./health-panel.tsx";
import { componentHref, LibraryGrid } from "./library-grid.tsx";
import { entriesFromSnapshots, groupLibrary, type LibraryGroup } from "./library-model.ts";
import { LibrarySidebar } from "./library-sidebar.tsx";
import { loadSnapshotLayer, type SnapshotLayer } from "./library-snapshots.tsx";
import { offlineDeviceScript } from "./offline-device-script.ts";

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/**
 * Library page (ADR 0006, decision 9): the components of the latest build of the selected branch,
 * whatever its status, from the build's Storybook catalog. With `testing` the cards gain
 * screenshots, statuses and design links, and the page the health panel.
 */
export async function renderLibraryPage(
  slug: string,
  branch?: string,
): Promise<RenderedContent | null> {
  const project = await new ProjectModel(getStore().db).getBySlug(slug);
  if (!project) return null;
  const build = await getLibraryBuild(project, branch);
  if (!build) return await renderEmptyLibrary(project);
  const data = await loadLibraryData(project, build);
  if (data.groups.length === 0) return renderNoStories(project, build);
  return (
    <DocumentLayout
      title="Library"
      nav={{ active: "library", projectSlug: project.slug, projectName: project.name }}
    >
      <LibraryHeader
        project={project}
        build={build}
        components={data.groups.length}
        stories={data.groups.reduce((total, group) => total + group.stories.length, 0)}
        branches={data.branches}
      />
      {data.layer && data.layer.design.projectLinks.length > 0 ? (
        <ProjectDesignLinks links={data.layer.design.projectLinks} />
      ) : null}
      <HealthSlot project={project} data={data.health} />
      <SidebarLayout
        label="Components"
        sidebar={
          <LibrarySidebar groups={data.groups} hrefOf={(group) => componentHref(project, group)} />
        }
      >
        <LibraryGrid groups={data.groups} project={project} build={build} layer={data.layer} />
        <div data-filter-empty hidden>
          <Meta center>No stories match your filter.</Meta>
        </div>
      </SidebarLayout>
    </DocumentLayout>
  );
}

/** Everything the library renders of a build: catalog groups, branches, and the `testing` layer. */
interface LibraryData {
  groups: LibraryGroup[];
  branches: string[];
  layer: SnapshotLayer | null;
  health: HealthPanelData | null;
}

/** Snapshot JSON the library never reads: the frozen-comparison and mode columns. */
const LIBRARY_OMITTED = ["comparisonMetadata", "mode"] as const;

async function loadLibraryData(project: Project, build: Build): Promise<LibraryData> {
  const testing = testingEnabled();
  const [catalog, snapshots, branches] = await Promise.all([
    catalogOf().load(project.id, build.id),
    testing
      ? new SnapshotModel(getStore().db).listByBuildOmitting(build.id, ...LIBRARY_OMITTED)
      : Promise.resolve([]),
    distinctBranches(project.id),
  ]);
  const entries = catalog?.entries ?? entriesFromSnapshots(snapshots);
  return {
    groups: groupLibrary(entries),
    branches,
    layer: snapshots.length > 0 ? await loadSnapshotLayer(project, snapshots) : null,
    health: testing ? await loadHealthPanel(project) : null,
  };
}

/** Latest build of the branch (default branch when none is chosen), whatever its status. */
async function getLibraryBuild(project: Project, branch?: string): Promise<Build | null> {
  const buildModel = new BuildModel(getStore().db);
  const trimmed = branch?.trim();
  const target = trimmed === undefined || trimmed === "" ? project.gitDefaultBranch : trimmed;
  const byBranch = await buildModel.list(project.id, { branch: target, limit: 1 });
  if (byBranch[0]) return byBranch[0];
  if (target !== project.gitDefaultBranch) {
    const defaults = await buildModel.list(project.id, {
      branch: project.gitDefaultBranch,
      limit: 1,
    });
    if (defaults[0]) return defaults[0];
  }
  return (await buildModel.list(project.id, { limit: 1 }))[0] ?? null;
}

async function distinctBranches(projectId: string): Promise<string[]> {
  const buildsList = await new BuildModel(getStore().db).list(projectId);
  return [...new Set(buildsList.map((b) => b.gitBranch))].toSorted((a, b) => a.localeCompare(b));
}

async function renderEmptyLibrary(project: Project): Promise<RenderedContent> {
  const origin = await getStore().publicOrigin?.url();
  return (
    <DocumentLayout
      title="Library"
      nav={{ active: "library", projectSlug: project.slug, projectName: project.name }}
    >
      <PageHeader
        title="Library"
        description={
          <>All stories/components from the latest build on {project.gitDefaultBranch}.</>
        }
      />
      <GetStarted project={project} origin={origin} />
    </DocumentLayout>
  );
}

/** A build with nothing to list: still publishing, failed, or its Storybook is gone. */
function renderNoStories(project: Project, build: Build): RenderedContent {
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  const preparing = build.status === "pending";
  return (
    <DocumentLayout
      title="Library"
      nav={{ active: "library", projectSlug: project.slug, projectName: project.name }}
    >
      <PageHeader
        title="Library"
        description={
          <>
            Latest build {build.gitBranch} · {build.gitSha.slice(0, 7)} · {build.status}
          </>
        }
      />
      <EmptyState
        title={preparing ? "Preparing the library" : "No stories in the latest build"}
        description={
          preparing
            ? "The latest build is still being published. Reload in a moment."
            : "The latest build has no readable Storybook index, so there is nothing to list."
        }
        action={
          <Button variant="secondary" href={urls.build(project.slug, build.id)}>
            View build
          </Button>
        }
      />
    </DocumentLayout>
  );
}

function LibraryHeader(props: {
  project: Project;
  build: Build;
  components: number;
  stories: number;
  branches: string[];
}): Rendered {
  const { project, build } = props;
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  return (
    <PageHeader
      title="Library"
      meta={
        <>
          {props.components} {props.components === 1 ? "component" : "components"} · {props.stories}{" "}
          {props.stories === 1 ? "story" : "stories"} · Latest build{" "}
          <a href={urls.build(project.slug, build.id)}>
            {build.gitBranch} · {build.gitSha.slice(0, 7)}
          </a>{" "}
          · <RelativeTime value={build.createdAt} />{" "}
          <Badge tone={statusTone(build.status)}>{statusLabel(build.status)}</Badge>
        </>
      }
      actions={
        <HStack>
          <FilterInput label="Filter stories" placeholder="Filter stories…" />
          <Button variant="ghost" icon="external-link" href={urls.short(build.id)}>
            View Storybook
          </Button>
          <KeepOfflineButton slug={project.slug} />
          {getStore().design.length > 0 ? (
            <Button variant="ghost" href={urls.designCoverage(project.slug)}>
              Design coverage
            </Button>
          ) : null}
          <BranchPicker project={project} build={build} branches={props.branches} />
        </HStack>
      }
    />
  );
}

/** One click from the Storybook link: keep this project on the device (trusted hosting only). */
function KeepOfflineButton(props: { slug: string }): Rendered | null {
  if (hostingModeOf(getStore().config) !== "trusted") return null;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        icon="download"
        type="button"
        data-offline-keep={props.slug}
        data-offline-state="idle"
        data-idle-label="Keep offline"
        data-kept-label="Kept offline"
      >
        Keep offline
      </Button>
      <InlineScript source={offlineDeviceScript()} />
    </>
  );
}

function BranchPicker(props: { project: Project; build: Build; branches: string[] }): Rendered {
  return (
    <Form method="get" action={`/projects/${props.project.slug}/library`}>
      <HStack>
        <SelectField
          label="Branch"
          name="branch"
          layout="inline"
          value={props.build.gitBranch}
          options={props.branches.map((b) => ({ value: b, label: b }))}
        />
        <Button variant="secondary" type="submit">
          View
        </Button>
      </HStack>
    </Form>
  );
}
