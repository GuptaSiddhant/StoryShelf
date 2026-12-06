// oxlint-disable typescript/promise-function-async -- Hono JSX may return Promise<HtmlEscapedString>
import type { BaselineCoverage, CaptureTrend, UnstableStory } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import { DocumentLayout, type RenderedContent } from "../shell/document.tsx";
import {
  Card,
  HStack,
  Meta,
  PageHeader,
  RelativeTime,
  SectionTitle,
  Stat,
  VStack,
} from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import { JobsSection, type QueueView } from "./compute-jobs.tsx";
import { formatDurationMs } from "./insights-model.ts";

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/** What the Activity page shows; the trend cards are null when a load was not asked for. */
export interface ProjectActivityData {
  project: Project;
  builds: Build[];
  queue: QueueView[];
  canRetry: boolean;
  trend: CaptureTrend;
  unstable: UnstableStory[];
  coverage: BaselineCoverage;
}

const sparkline = css`
  /* activity-sparkline */
  display: block;
  width: 100%;
  max-width: 28rem;
  height: 3rem;
  color: var(--accent-fg);
`;

const STORY_LINK_LIMIT = 10;

/** Bars of the capture time of each build, oldest on the left; heights scale to the slowest. */
function Sparkline(props: { trend: CaptureTrend }): Rendered {
  const { points } = props.trend;
  const slowest = Math.max(1, ...points.map((point) => point.durationMs));
  const step = 100 / points.length;
  return (
    <svg
      class={sparkline}
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      role="img"
      aria-label={`Capture time of the last ${points.length} default-branch builds`}
    >
      {points.map((point, index) => {
        const height = Math.max(1, (point.durationMs / slowest) * 40);
        return (
          <rect
            key={point.buildId}
            x={index * step + step * 0.1}
            y={40 - height}
            width={step * 0.8}
            height={height}
            fill="currentColor"
          >
            <title>{formatDurationMs(point.durationMs)}</title>
          </rect>
        );
      })}
    </svg>
  );
}

function CaptureTimeCard(props: { trend: CaptureTrend }): Rendered {
  const { trend } = props;
  return (
    <Card>
      <SectionTitle>Capture time</SectionTitle>
      {trend.points.length === 0 ? (
        <Meta>No timed default-branch builds yet.</Meta>
      ) : (
        <VStack>
          <HStack justify="between" wrap>
            <Stat
              label="Median"
              value={trend.medianMs === null ? null : formatDurationMs(trend.medianMs)}
            />
            <Stat
              label="Latest"
              value={trend.latestMs === null ? null : formatDurationMs(trend.latestMs)}
            />
            <Stat label="Builds" value={trend.points.length} />
          </HStack>
          <Sparkline trend={trend} />
          <Meta>Total capture time of the last 30 builds on the default branch, oldest first.</Meta>
        </VStack>
      )}
    </Card>
  );
}

function StoryLink(props: {
  slug: string;
  story: { title: string; name: string; importPath: string | null };
}): Rendered {
  const { slug, story } = props;
  const label = `${story.title} / ${story.name}`;
  if (!story.importPath) {
    return <span>{label}</span>;
  }
  return <a href={createUrlBuilder("/").component(slug, story.importPath)}>{label}</a>;
}

function UnstableCard(props: { slug: string; stories: UnstableStory[] }): Rendered {
  const { slug, stories } = props;
  return (
    <Card>
      <SectionTitle>Most unstable stories</SectionTitle>
      {stories.length === 0 ? (
        <Meta>No story changed or rendered differently twice in the last 30 builds.</Meta>
      ) : (
        <VStack gap="sm">
          {stories.slice(0, STORY_LINK_LIMIT).map((story) => (
            <HStack key={story.storyId} justify="between">
              <StoryLink slug={slug} story={story} />
              <Meta as="span">
                {story.count} {story.count === 1 ? "build" : "builds"}
              </Meta>
            </HStack>
          ))}
          <Meta>Builds, of the last 30, in which the story changed or proved unstable.</Meta>
        </VStack>
      )}
    </Card>
  );
}

function CoverageCard(props: { slug: string; coverage: BaselineCoverage }): Rendered {
  const { slug, coverage } = props;
  const { uncovered, staleBranches } = coverage;
  return (
    <Card>
      <SectionTitle>Baseline coverage</SectionTitle>
      <VStack>
        <HStack justify="between" wrap>
          <Stat
            label="Stories without a baseline"
            value={coverage.stories === 0 ? null : uncovered.length}
          />
          <Stat label="Stale branches" value={staleBranches.length} />
        </HStack>
        {uncovered.length > 0 ? (
          <VStack gap="sm">
            {uncovered.slice(0, STORY_LINK_LIMIT).map((story) => (
              <StoryLink key={story.storyId} slug={slug} story={story} />
            ))}
            {uncovered.length > STORY_LINK_LIMIT ? (
              <Meta>and {uncovered.length - STORY_LINK_LIMIT} more</Meta>
            ) : null}
          </VStack>
        ) : (
          <Meta>
            {coverage.stories === 0
              ? "No default-branch build to measure against yet."
              : "Every story has a default-branch baseline."}
          </Meta>
        )}
        {staleBranches.map((row) => (
          <HStack key={row.branch} justify="between">
            <strong>{row.branch}</strong>
            <Meta as="span">
              newest baseline <RelativeTime value={row.newestAt} />
            </Meta>
          </HStack>
        ))}
        {staleBranches.length === 0 ? (
          <Meta>No branch has baselines older than 30 days.</Meta>
        ) : null}
      </VStack>
    </Card>
  );
}

/** The project's Activity page: the live queue and recent builds first, then trends and coverage. */
export function renderProjectActivityPage(data: ProjectActivityData): RenderedContent {
  const { project } = data;
  return (
    <DocumentLayout
      title={`${project.name} · Activity`}
      nav={{
        active: "activity",
        tab: "activity",
        projectSlug: project.slug,
        projectName: project.name,
      }}
    >
      <PageHeader
        title="Activity"
        description={<>Captures, trends and baseline coverage for {project.name}.</>}
      />
      <VStack gap="lg">
        <JobsSection
          project={project}
          builds={data.builds}
          queue={data.queue}
          canRetry={data.canRetry}
        />
        <CaptureTimeCard trend={data.trend} />
        <UnstableCard slug={project.slug} stories={data.unstable} />
        <CoverageCard slug={project.slug} coverage={data.coverage} />
      </VStack>
    </DocumentLayout>
  );
}
