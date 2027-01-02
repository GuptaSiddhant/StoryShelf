/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
import { isMismatchRow } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
import type { ListedSnapshot } from "../listed-snapshot.ts";
import { Alert, VStack } from "../ui/components.tsx";
import { diffPercent, snapshotPageUrl, snapshotVariant } from "./build-diff-model.ts";
import { RediffForm, StaleBaselineLine } from "./build-diff-stale.tsx";
import {
  MIGRATED_LABEL,
  describeChange,
  environmentChangeOf,
  isMigrated,
  labelOf,
  migrationCompared,
  migrationOutcome,
  summariseEnvironmentChanges,
  summarisePartlyUnknown,
  type EnvironmentChangeSummary,
} from "./environment-change.ts";
/**
 * Build-level note: some snapshots were captured in a different environment than their baseline.
 * The default branch migrates them (ADR 0038); a feature branch diffs them for review (ADR 0005).
 */
export function EnvironmentChangeNotice(props: {
  project: Project;
  build: Build;
  snapshots: readonly ListedSnapshot[];
  /** Offer the re-diff that clears a blocking mismatch once the baselines have migrated. */
  canReview?: boolean;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const unknown = summarisePartlyUnknown(props.snapshots);
  const changed = props.build.isDefault ? (
    <EnvironmentMigrationNotice {...props} />
  ) : (
    <EnvironmentMismatchNotice {...props} />
  );
  return unknown ? (
    <>
      {changed}
      <PartlyUnknownNotice count={unknown.count} fields={unknown.fields} />
    </>
  ) : (
    changed
  );
}

/** The measurement version changed: some components were compared as unknown, not as different. */
function PartlyUnknownNotice(props: {
  count: number;
  fields: string[];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { count, fields } = props;
  return (
    <Alert tone="info" title="Environment partly unknown (measurement updated)">
      {count} {count === 1 ? "snapshot has" : "snapshots have"} a baseline whose environment was
      measured an older way, so the {fields.join(", ")} could not be compared. They are not treated
      as a change, and nothing was migrated because of them.
    </Alert>
  );
}

/** "the browser version, installed fonts changed (124 → 126)". */
function whatChanged(summary: EnvironmentChangeSummary): string {
  const { fields, browserVersion } = summary;
  return `the ${fields.join(", ")} changed${
    browserVersion ? ` (${browserVersion.from} → ${browserVersion.to})` : ""
  }`;
}

/** How many of the most different migrated snapshots the notice links to. */
const LINKED_DIFFERENCES = 5;

/** A default-branch build: how many baselines migrated, and what the comparisons showed. */
function EnvironmentMigrationNotice(props: {
  project: Project;
  build: Build;
  snapshots: readonly ListedSnapshot[];
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const { project, build, snapshots } = props;
  const summary = summariseEnvironmentChanges(snapshots);
  if (!summary) {
    return null;
  }
  const outcome = migrationOutcome(snapshots, build);
  return (
    <Alert tone="info" title={MIGRATED_LABEL}>
      <p>
        {outcome.count} of {snapshots.length} {snapshots.length === 1 ? "snapshot" : "snapshots"} in
        this build moved {outcome.count === 1 ? "its baseline" : "their baselines"} to a new capture
        environment without review, because {whatChanged(summary)}. Baselines this build did not
        capture keep their earlier environment.
      </p>
      <p>
        Compared with the previous images: {outcome.different.length} differ, {outcome.within}{" "}
        within tolerance, {outcome.notCompared} not compared. A difference may come from the
        environment or from the code.
      </p>
      <LargestDifferences project={project} build={build} different={outcome.different} />
    </Alert>
  );
}

/** Links to the migrated snapshots that differ most: where a masked regression would show. */
function LargestDifferences(props: {
  project: Project;
  build: Build;
  different: readonly ListedSnapshot[];
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const { project, build, different } = props;
  if (different.length === 0) {
    return null;
  }
  return (
    <p>
      Largest differences:{" "}
      {different
        .slice(0, LINKED_DIFFERENCES)
        .map((snapshot, index): HtmlEscapedString | Promise<HtmlEscapedString> => (
          <span key={snapshot.id}>
            {index > 0 ? ", " : ""}
            <a href={snapshotPageUrl(project, build, snapshot.id)}>
              {snapshot.storyTitle} / {snapshot.storyName}
            </a>{" "}
            ({snapshotVariant(snapshot)}, {diffPercent(snapshot)})
          </span>
        ))}
    </p>
  );
}

/** Any other branch: the snapshots were diffed, against a baseline of another environment. */
function EnvironmentMismatchNotice(props: {
  project: Project;
  build: Build;
  snapshots: readonly ListedSnapshot[];
  canReview?: boolean;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const { project, build, canReview } = props;
  const summary = summariseEnvironmentChanges(
    props.snapshots.filter((snapshot) => isMismatchRow(snapshot, build)),
  );
  if (!summary) {
    return null;
  }
  const { count } = summary;
  const what = `${count} ${count === 1 ? "snapshot was" : "snapshots were"} compared against a baseline from a different capture environment: ${whatChanged(summary)}.`;
  if (project.strictEnvironment !== true) {
    return (
      <Alert tone="warning" title="Environment mismatch">
        {what} A difference may come from the environment rather than the code; once the default
        branch captures in the new environment, a re-diff compares like with like.
      </Alert>
    );
  }
  return (
    <Alert tone="danger" title="Environment mismatch blocks the check">
      <VStack>
        <span>
          {what} This project blocks the testing check on that, whether or not pixels changed, and
          approving changes does not lift it.
        </span>
        <span>
          Capture the default branch in the new environment first. Then re-diff this build; for
          snapshots that are already approved or rejected, use Retry capture or push a commit.
        </span>
        {canReview ? <RediffForm project={project} build={build} /> : null}
      </VStack>
    </Alert>
  );
}

/** Per-snapshot note shown above the viewer for a snapshot whose capture environment changed. */
export function EnvironmentChangeSnapshotNotice(props: {
  snapshot: Pick<ListedSnapshot, "envChange">;
  build: Pick<Build, "isDefault">;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const change = environmentChangeOf(props.snapshot);
  if (!change) {
    return null;
  }
  const unknown = (change.unknown ?? []).map((field) => labelOf(field));
  const note = unknown.length > 0 ? <PartlyUnknownNotice count={1} fields={unknown} /> : null;
  if (change.changed.length === 0) {
    return note;
  }
  const what = describeChange(change);
  return (
    <>
      {isMigrated(props.snapshot, props.build) ? (
        <Alert tone="info" title={MIGRATED_LABEL}>
          The baseline moved to this capture without review because the environment changed: {what}.{" "}
          {migrationCompared(props.snapshot)
            ? "The previous image is compared below; a difference may come from the environment or from the code."
            : "No pixel comparison with the previous image is available."}
        </Alert>
      ) : (
        <Alert tone="warning" title="Environment mismatch">
          The baseline was captured in a different environment ({what}), so a difference may come
          from the environment rather than the code.
        </Alert>
      )}
      {note}
    </>
  );
}

/** Build-level notices above the review grid: stale baselines and environment migrations. */
export function ReviewNotices(props: {
  project: Project;
  build: Build;
  snapshots: readonly ListedSnapshot[];
  drifted: Record<string, unknown>;
  canReview: boolean;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { project, build, snapshots, drifted, canReview } = props;
  const staleCount = Object.keys(drifted).length;
  return (
    <>
      {staleCount > 0 ? (
        <StaleBaselineLine
          project={project}
          build={build}
          staleCount={staleCount}
          canReview={canReview}
        />
      ) : null}
      <EnvironmentChangeNotice
        project={project}
        build={build}
        snapshots={snapshots}
        canReview={canReview}
      />
    </>
  );
}
