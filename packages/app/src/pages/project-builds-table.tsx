import { contentHostSuffix } from "@storyshelf/core/config";
import type { Build, Project } from "@storyshelf/core/schema";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import { getStore, testingEnabled } from "../store.ts";
import {
  Avatar,
  Badge,
  Button,
  HStack,
  Meta,
  RelativeTime,
  Table,
  statusLabel,
  statusTone,
  Absent,
} from "../ui/components.tsx";
import { css } from "../ui/css.ts";
import { type SkipSource, noStoryChangedText, skipSourceSha } from "./skipped-source.ts";
const buildCell = css`
  /* build-cell */
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  max-width: 38ch;
  & strong a {
    color: var(--text-primary);
  }
  & strong a:hover {
    color: var(--accent-fg);
  }
`;

const messageLine = css`
  /* build-message */
  overflow: hidden;
  color: var(--text-secondary);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
`;

/** At 880px and below the Author and Created columns fold into the Build cell's second line. */
const hideNarrow = css`
  /* build-hide-narrow */
  @media (max-width: 880px) {
    & {
      display: none;
    }
  }
`;

const foldedMeta = css`
  /* build-folded-meta */
  display: none;
  @media (max-width: 880px) {
    & {
      display: block;
    }
  }
`;

const authorCell = css`
  /* build-author */
  display: flex;
  gap: var(--space-2);
  align-items: center;
  white-space: nowrap;
`;

/** "4 to review · 1 approved · 1 rejected · 12 snapshots", leaving out zero counts. */
export function changeSummary(build: Build, migrated = 0): string {
  const counts: [number, string][] = [
    [build.changedCount, "to review"],
    // The stored count holds every accepted snapshot, migrations included.
    [build.approvedCount - migrated, "approved"],
    [build.rejectedCount, "rejected"],
    [migrated, migrated === 1 ? "environment migration" : "environment migrations"],
  ];
  return [
    ...counts.filter(([count]) => count > 0).map(([count, text]) => `${count} ${text}`),
    `${build.snapshotCount} ${build.snapshotCount === 1 ? "snapshot" : "snapshots"}`,
  ].join(" · ");
}

/** "No story changed since a1b2c3d", the sha linking to the build this one repeats. */
function SkippedSummary({
  project,
  build,
  source,
}: {
  project: Project;
  build: Build;
  source: SkipSource | undefined;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  const sha = skipSourceSha(build, source);
  if (!source?.build || !sha) {
    return <>{noStoryChangedText(sha)}</>;
  }
  return (
    <>
      No story changed since <a href={urls.build(project.slug, source.build.id)}>{sha}</a>
    </>
  );
}

function BuildSummaryCell({
  project,
  build,
}: {
  project: Project;
  build: Build;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  return (
    <div class={buildCell}>
      <strong>
        <a href={urls.build(project.slug, build.id)}>{build.gitBranch}</a>{" "}
        <Meta as="span" mono>
          {build.gitSha.slice(0, 7)}
        </Meta>
      </strong>
      <span class={messageLine}>{build.message ?? "No message"}</span>
      <span class={foldedMeta}>
        <Meta as="span">
          {build.authorName ? `${build.authorName} · ` : ""}
          <RelativeTime value={build.createdAt} />
        </Meta>
      </span>
    </div>
  );
}

function BuildActions({
  project,
  build,
  source,
}: {
  project: Project;
  build: Build;
  source: SkipSource | undefined;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
  // The diff page is a testing route; hosting-only instances link to the build page.
  const needsReview = build.status === "reviewing" && testingEnabled();
  // A skipped build has no Storybook of its own: link the source's, while it is available.
  const skipped = build.status === "skipped";
  const storybookId = skipped ? source?.build?.id : build.id;
  const showStorybook = skipped ? source?.storybook === true && Boolean(storybookId) : true;
  const storybookLabel = skipped ? "View source Storybook" : "View Storybook";
  return (
    <HStack wrap={false} justify="end">
      <Button
        variant={needsReview ? "primary" : "secondary"}
        size="sm"
        href={urls.buildDiff(project.slug, build.id)}
      >
        {needsReview ? "Review" : "View"}
      </Button>
      {showStorybook ? (
        <Button
          variant="ghost"
          size="sm"
          icon="external-link"
          href={urls.short(storybookId ?? build.id)}
          aria-label={storybookLabel}
          title={storybookLabel}
        />
      ) : null}
    </HStack>
  );
}

function BuildRow({
  project,
  build,
  source,
  migrated,
}: {
  project: Project;
  build: Build;
  source: SkipSource | undefined;
  migrated: number | undefined;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <tr>
      <td class="nowrap">
        <BuildSummaryCell project={project} build={build} />
      </td>
      <td data-label="Status">
        <Badge tone={statusTone(build.status)} icon>
          {statusLabel(build.status)}
        </Badge>
      </td>
      <td class="nowrap" data-label="Changes">
        <Meta as="span">
          {build.status === "skipped" ? (
            <SkippedSummary project={project} build={build} source={source} />
          ) : (
            changeSummary(build, migrated)
          )}
        </Meta>
      </td>
      <td class={hideNarrow}>
        <div class={authorCell}>
          {build.authorName ? <Avatar name={build.authorName} size="sm" /> : null}
          <span>{build.authorName ?? <Absent />}</span>
        </div>
      </td>
      <td class={hideNarrow}>
        <Meta as="span">
          <RelativeTime value={build.createdAt} />
        </Meta>
      </td>
      <td class="nowrap">
        <BuildActions project={project} build={build} source={source} />
      </td>
    </tr>
  );
}

/** Builds as a table: branch/sha, status, change summary, author, age, actions. */
export function BuildsTable({
  project,
  builds,
  sources = new Map(),
  migrated = new Map(),
}: {
  project: Project;
  builds: Build[];
  /** What each skipped build repeats, keyed by the skipped build's id. */
  sources?: Map<string, SkipSource>;
  /** Snapshots each build migrated to a new capture environment, keyed by build id. */
  migrated?: ReadonlyMap<string, number>;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return (
    <Table label="Builds" stackOnPhone>
      <table>
        <thead>
          <tr>
            <th>Build</th>
            <th>Status</th>
            <th>Changes</th>
            <th class={hideNarrow}>Author</th>
            <th class={hideNarrow}>Created</th>
            <th>
              <span class="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {builds.map((build) => (
            <BuildRow
              key={build.id}
              project={project}
              build={build}
              source={sources.get(build.id)}
              migrated={migrated.get(build.id)}
            />
          ))}
        </tbody>
      </table>
    </Table>
  );
}
