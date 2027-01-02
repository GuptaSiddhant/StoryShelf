import { groupComponents } from "@storyshelf/core/catalog";
import type { parseTestResults } from "@storyshelf/core/models";
import { CaptureAttemptModel, LabelModel } from "@storyshelf/core/models";
import type { Build, CaptureAttempt, Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
import { loadReviewSection, type ReviewSectionData } from "../routers/review-section.handlers.ts";
import { catalogOf, getStore, testingEnabled } from "../store.ts";
import {
  Alert,
  Badge,
  DefinitionList,
  Disclosure,
  HStack,
  Meta,
  VStack,
} from "../ui/components.tsx";
import { a11ySummaryNote, type A11ySummary } from "./a11y-violations.tsx";
import { attemptDurationMs, formatDuration } from "./build-attempt-model.ts";
import { attemptUrls } from "./build-attempt.tsx";
import { DefaultBranchNotice } from "./build-branch-notice.tsx";
import { StaleBaselineNotice } from "./build-diff-stale.tsx";
import { failureReason } from "./build-diff-status.ts";
import { TestsCard } from "./build-tests.tsx";
import { ChangeRequestsCard } from "./review-change-requests.tsx";
import { ChangesetCard } from "./review-changeset.tsx";
import { CommentsCard } from "./review-comments.tsx";
import { VerdictCard } from "./review-verdict.tsx";

type Rendered = HtmlEscapedString | Promise<HtmlEscapedString>;

/** Everything the build page's details panel and header read besides the snapshots. */
export interface BuildDetailsData {
  /** Whether capture is on; off, the page is review only. */
  testing: boolean;
  /** An accepted build that was uploaded without capture. */
  published: boolean;
  labels: { typeKey: string; value: string }[];
  /** Catalog counts; null when the build has no catalog. */
  components: number | null;
  stories: number | null;
  /** The newest capture attempt (summary only, never its log lines); null when there is none. */
  latestAttempt: CaptureAttempt | null;
  /** How many capture attempts the build has. */
  attemptCount: number;
  /** Review section; null while the project has review off. */
  review: ReviewSectionData | null;
}

/** Load what the build page needs beyond the snapshots (latest attempt, labels, catalog, review). */
export async function loadBuildDetails(project: Project, build: Build): Promise<BuildDetailsData> {
  const { db } = getStore();
  const attempts = await new CaptureAttemptModel(db).listByBuild(build.id).catch(() => []);
  const [catalog, labels] = await Promise.all([
    catalogOf()
      .load(project.id, build.id)
      .catch(() => null),
    new LabelModel(db).listForBuild(build.id).catch(() => []),
  ]);
  return {
    testing: testingEnabled(),
    published: build.status === "approved" && attempts.length === 0,
    labels,
    components: catalog ? groupComponents(catalog.entries).length : null,
    stories: catalog ? catalog.entries.filter((entry) => entry.type === "story").length : null,
    latestAttempt: attempts.at(-1) ?? null,
    attemptCount: attempts.length,
    review: await loadReviewSection(project, build, catalog).catch(() => null),
  };
}

/** "Captured in 2m 14s · attempt 2 of 2 · View log · All attempts" for the details panel. */
function AttemptSummary(props: {
  project: Project;
  build: Build;
  details: BuildDetailsData;
}): Rendered | null {
  const { project, build, details } = props;
  const { latestAttempt: attempt } = details;
  if (!details.testing || !attempt) {
    return null;
  }
  const urls = attemptUrls();
  const ms = attemptDurationMs(attempt);
  return (
    <Meta as="p">
      {ms === null ? "" : `Captured in ${formatDuration(ms)} · `}
      attempt {attempt.attemptNo} of {details.attemptCount} ·{" "}
      <a href={urls.attempt(project.slug, build.id, attempt.attemptNo)}>View log</a> ·{" "}
      <a href={urls.attempts(project.slug, build.id)}>All attempts</a>
    </Meta>
  );
}

/** A failed build's reason: the first line of the newest attempt's error, linked to its page. */
function FailureAlert(props: {
  project: Project;
  build: Build;
  details: BuildDetailsData;
}): Rendered | null {
  const { project, build, details } = props;
  const attempt = details.latestAttempt;
  const reason = failureReason(details);
  if (build.status !== "failed" || !attempt) {
    return null;
  }
  return (
    <Alert tone="danger" title="Capture failed">
      {reason ?? "No reason was recorded."}
      {details.testing ? (
        <>
          {" "}
          <a href={attemptUrls().attempt(project.slug, build.id, attempt.attemptNo)}>
            See the full log
          </a>
        </>
      ) : null}
    </Alert>
  );
}

/** Counts of the build's snapshots; `migrated` ones are not counted as unchanged. */
interface SnapshotCounts {
  snapshots: number;
  migrated: number;
}

/** The build's numbers as label/value pairs (capture counts only with capture on). */
export function detailItems(
  build: Build,
  details: BuildDetailsData,
  counts: SnapshotCounts,
  a11y: A11ySummary,
): { label: string; value: string | number; note?: string }[] {
  const catalog =
    details.components === null || details.stories === null
      ? []
      : [
          { label: "Components", value: details.components },
          { label: "Stories", value: details.stories },
        ];
  if (!details.testing) {
    return catalog;
  }
  return [
    ...catalog,
    { label: "Snapshots", value: counts.snapshots },
    { label: "Inherited (reused without rendering)", value: build.inheritedCount },
    { label: "Changed / new", value: build.changedCount },
    { label: "Approved / unchanged", value: Math.max(0, build.approvedCount - counts.migrated) },
    { label: "Environment migrated", value: counts.migrated },
    { label: "Accessibility findings", value: a11y.findings, note: a11ySummaryNote(a11y) },
  ].filter((item) => Boolean(item.value) || item.label === "Accessibility findings");
}

/** Captured-how line: affected or full capture, and the labels. */
function BuildTags(props: { build: Build; details: BuildDetailsData }): Rendered {
  const { build, details } = props;
  const selective = build.affectedOnly && build.affectedImportPaths !== null;
  return (
    <HStack>
      {details.testing ? (
        <Badge tone={selective ? "info" : "neutral"}>
          {selective ? "Affected capture" : "Full capture"}
        </Badge>
      ) : null}
      {details.labels.map((label): Rendered => (
        <Badge key={`${label.typeKey}:${label.value}`} tone="neutral">
          {label.typeKey}: {label.value}
        </Badge>
      ))}
    </HStack>
  );
}

interface BuildDetailsProps {
  project: Project;
  build: Build;
  details: BuildDetailsData;
  counts: SnapshotCounts;
  a11y: A11ySummary;
  staleCount: number;
  canReview: boolean;
  tests: ReturnType<typeof parseTestResults>;
}

/** The collapsed details panel: metadata only (numbers, changes, stale baseline, tests, latest attempt). */
export function BuildDetails(props: BuildDetailsProps): Rendered {
  const { project, build, details, staleCount, canReview } = props;
  return (
    <Disclosure title="Build details" open={build.status === "failed"}>
      <VStack>
        <FailureAlert project={project} build={build} details={details} />
        <BuildTags build={build} details={details} />
        <AttemptSummary project={project} build={build} details={details} />
        <DefinitionList items={detailItems(build, details, props.counts, props.a11y)} />
        {details.testing ? (
          <DefaultBranchNotice project={project} build={build} canReview={canReview} />
        ) : null}
        {details.testing && staleCount > 0 ? (
          <StaleBaselineNotice
            project={project}
            build={build}
            staleCount={staleCount}
            canReview={canReview}
          />
        ) : null}
        {details.review ? <ChangesetCard data={details.review} /> : null}
        <TestsCard results={props.tests} />
      </VStack>
    </Disclosure>
  );
}

/** The verdict and requested changes, with the build's header and status where the verdict is. */
export function ReviewActionsSection(props: { details: BuildDetailsData }): Rendered | null {
  const { review } = props.details;
  return review ? (
    <VStack gap="lg">
      <VerdictCard data={review} />
      <ChangeRequestsCard data={review} />
    </VStack>
  ) : null;
}

/** The build's discussion: its own section below the details and the review stage. */
export function BuildCommentsSection(props: { details: BuildDetailsData }): Rendered | null {
  const { review } = props.details;
  return review ? <CommentsCard data={review} /> : null;
}
