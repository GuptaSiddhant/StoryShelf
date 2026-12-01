import { contentHostSuffix } from "@storyshelf/core/config";
import { BuildModel, SnapshotModel } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";
import { createUrlBuilder } from "@storyshelf/core/urls";
import { loadHealthBadge } from "../insights/health-panel.ts";
import { visibleProjects } from "../project-visibility.ts";
import { DocumentLayout, type RenderedContent } from "../shell/document.tsx";
import { getStore } from "../store.ts";
import {
  Button,
  Card,
  CodeBlock,
  EmptyState,
  FilterInput,
  HStack,
  Meta,
  PageHeader,
  VStack,
  Disclosure,
} from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import { cliCreateAvailable } from "./cli-create.ts";
import { ProjectCard, type ProjectSummary } from "./projects-card.tsx";
const projectGrid = css`
  /* project-grid */
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
  gap: var(--space-4);
`;

/** The only snapshot fields the overview reads: the status to count and the names on a preview. */
const PREVIEW_COLUMNS = ["status", "storyTitle", "storyName"] as const;

/** Latest build, a few previews, and the review backlog for one project. */
async function summarize(project: Project): Promise<ProjectSummary> {
  const { db } = getStore();
  const [latest] = await new BuildModel(db).list(project.id);
  const health = await loadHealthBadge(project);
  if (!latest) {
    return { project, latest: null, previews: [], pending: 0, health };
  }
  const snapshots = await new SnapshotModel(db).listByBuildPick(latest.id, PREVIEW_COLUMNS);
  const pending = snapshots.filter((snap) => snap.status === "new" || snap.status === "changed");
  const preferred = pending.length > 0 ? pending : snapshots;
  return { project, latest, previews: preferred.slice(0, 3), pending: pending.length, health };
}

/** Copy-ready steps to get a first build uploaded; `create` is suggested only while no project exists. */
function SetupGuide({ open }: { open: boolean }): ReturnType<typeof Card> {
  const withCli = cliCreateAvailable();
  return (
    <Card>
      <Disclosure variant="inline" title="Set up your first upload" open={open}>
        <VStack>
          {open && withCli ? (
            <>
              <Meta>1. Create a project (writes .storybook/storyshelf.json for later runs).</Meta>
              <CodeBlock code='npx storyshelf create --url http://localhost:3000 --name "My Storybook" --token $SHELF_ADMIN_TOKEN' />
            </>
          ) : null}
          {open && !withCli ? <Meta>1. Choose New project, above.</Meta> : null}
          <Meta>
            {open ? "2" : "1"}. Open your project: its Library shows a token and the upload command.
          </Meta>
          <Meta>{open ? "3" : "2"}. Upload your built Storybook.</Meta>
          <CodeBlock code="npx storyshelf" />
        </VStack>
      </Disclosure>
    </Card>
  );
}

/** The filterable grid of project cards, each with its own set of links. */
function ProjectGrid({
  summaries,
  urls,
}: {
  summaries: ProjectSummary[];
  urls: ReturnType<typeof createUrlBuilder>;
}): ReturnType<typeof Card> {
  return (
    <div class={projectGrid} data-filter-scope>
      {summaries.map((summary) => (
        <ProjectCard
          key={summary.project.id}
          summary={summary}
          urls={{
            library: urls.library(summary.project.slug),
            review: summary.latest
              ? urls.buildDiff(summary.project.slug, summary.latest.id)
              : urls.library(summary.project.slug),
          }}
        />
      ))}
      <div data-filter-empty hidden>
        <Meta center>No projects match your filter.</Meta>
      </div>
    </div>
  );
}

/** Projects overview: searchable project cards with review state, plus setup help. */
export async function renderProjectsPage(): Promise<RenderedContent> {
  const { db, user, config } = getStore();
  const urls = createUrlBuilder("/", contentHostSuffix(config));
  const projects = await visibleProjects(db);
  const summaries = await Promise.all(projects.map((project) => summarize(project)));
  const canCreate = !user || user.role === "admin" || user.role === "member";
  const newProject = canCreate ? (
    <Button variant="primary" icon="plus" href={urls.projectsNew()}>
      New project
    </Button>
  ) : null;
  // A signed-in non-admin with no project has nothing to set up here: the steps are an admin's.
  const notAddedYet = user !== null && user.role !== "admin" && projects.length === 0;

  return (
    <DocumentLayout title="Projects" nav={{ active: "projects" }}>
      <PageHeader
        title="Projects"
        description="Each project is one Storybook. Create a project, then upload builds from CI."
        actions={newProject}
      />
      <VStack gap="lg">
        {projects.length > 1 ? (
          <HStack>
            <FilterInput label="Filter projects" placeholder="Filter projects…" />
          </HStack>
        ) : null}
        {projects.length === 0 && notAddedYet ? (
          <EmptyState
            title="No projects yet"
            description="You have not been added to a project yet. Ask an admin."
          />
        ) : null}
        {projects.length === 0 && !notAddedYet ? (
          <EmptyState
            title="No projects yet"
            description="Create your first project to start visual testing."
            action={newProject}
          />
        ) : null}
        {projects.length > 0 ? <ProjectGrid summaries={summaries} urls={urls} /> : null}
        {notAddedYet ? null : <SetupGuide open={projects.length === 0} />}
      </VStack>
    </DocumentLayout>
  );
}
