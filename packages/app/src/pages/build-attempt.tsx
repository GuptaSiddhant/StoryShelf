import { contentHostSuffix } from "@storyshelf/core/config";
import { CaptureAttemptModel, CaptureLogModel } from "@storyshelf/core/models";
import type { Build, CaptureAttempt, CaptureLog, Project } from "@storyshelf/core/schema";
import { createUrlBuilder, type UrlBuilder } from "@storyshelf/core/urls";
import { DocumentLayout, type NavConfig, type RenderedContent } from "../shell/document.tsx";
import { getStore } from "../store.ts";
import {
  Alert,
  Badge,
  Button,
  DefinitionList,
  HStack,
  LogView,
  PageHeader,
  Segmented,
  formatAbsolute,
  VStack,
  statusLabel,
  statusTone,
} from "../ui/components.tsx";
import {
  TAIL_LIMIT,
  attemptDurationText,
  countLabels,
  logCounts,
  visibleLog,
  type LogFilter,
} from "./build-attempt-model.ts";

type Rendered = ReturnType<typeof HStack>;

/** The urls every attempt page builds its links with. */
export function attemptUrls(): UrlBuilder {
  return createUrlBuilder("/", contentHostSuffix(getStore().config));
}

const time = (value: string | null, none: string): string => (value ? formatAbsolute(value) : none);

/** The attempt's header facts as label/value rows. */
function attemptFacts(attempt: CaptureAttempt): { label: string; value: string | number }[] {
  return [
    { label: "Queued", value: time(attempt.queuedAt, "Not recorded") },
    { label: "Started", value: time(attempt.startedAt, "Not started") },
    { label: "Finished", value: time(attempt.finishedAt, "Not finished") },
    { label: "Duration", value: attemptDurationText(attempt) ?? "Not available" },
    { label: "Stories", value: attempt.storyCount },
    { label: "Failed stories", value: attempt.failedCount },
    { label: "Request id", value: attempt.reqId ?? "None" },
  ];
}

/** Previous and next attempt of the build, when there are any. */
function Neighbours(props: {
  project: Project;
  build: Build;
  attemptNo: number;
  all: CaptureAttempt[];
}): Rendered {
  const { project, build, attemptNo, all } = props;
  const urls = attemptUrls();
  const nos = all.map((item) => item.attemptNo);
  const previous = nos.findLast((no) => no < attemptNo);
  const next = nos.find((no) => no > attemptNo);
  return (
    <HStack>
      {previous === undefined ? null : (
        <Button variant="secondary" size="sm" href={urls.attempt(project.slug, build.id, previous)}>
          Attempt {previous}
        </Button>
      )}
      {next === undefined ? null : (
        <Button variant="secondary" size="sm" href={urls.attempt(project.slug, build.id, next)}>
          Attempt {next}
        </Button>
      )}
    </HStack>
  );
}

/** The error counts as links to their filters: "1 error · 3 warnings · 214 lines". */
function LevelFilter(props: {
  project: Project;
  build: Build;
  attemptNo: number;
  lines: CaptureLog[];
  filter: LogFilter;
}): Rendered {
  const { project, build, attemptNo, lines, filter } = props;
  const urls = attemptUrls();
  const counts = logCounts(lines);
  const labels = countLabels(counts);
  const href = (level?: "warn" | "error"): string =>
    urls.attempt(project.slug, build.id, attemptNo, level);
  return (
    <Segmented
      label="Filter the log by level"
      items={[
        { label: labels.errors, value: "error", href: href("error"), active: filter === "error" },
        {
          label: labels.warnings,
          value: "warn",
          href: href("warn"),
          active: filter === "warn",
        },
        { label: labels.lines, value: "all", href: href(), active: filter === "all" },
      ]}
    />
  );
}

/** The log's own heading row: filter, the tail notice and the download link. */
function LogSection(props: {
  project: Project;
  build: Build;
  attempt: CaptureAttempt;
  lines: CaptureLog[];
  filter: LogFilter;
}): Rendered {
  const { project, build, attempt, lines, filter } = props;
  const urls = attemptUrls();
  const log = visibleLog(attempt, lines, filter);
  const raw = urls.attemptLog(project.slug, build.id, attempt.attemptNo);
  return (
    <VStack>
      <HStack justify="between" wrap>
        <LevelFilter
          project={project}
          build={build}
          attemptNo={attempt.attemptNo}
          lines={lines}
          filter={filter}
        />
        <Button variant="secondary" size="sm" icon="download" href={raw} download="">
          Download log.txt
        </Button>
      </HStack>
      {log.truncated ? (
        <Alert tone="info" role="status">
          Showing the last {TAIL_LIMIT} of {log.matching} lines. Full log: <a href={raw}>log.txt</a>
        </Alert>
      ) : null}
      <LogView
        rows={log.rows}
        label={`Log of attempt ${attempt.attemptNo}`}
        empty={
          lines.length === 0 ? "No log lines were recorded for this attempt." : "No lines match."
        }
      />
    </VStack>
  );
}

/** The shell's nav: Builds active, and the build, its attempts and this attempt as the trail. */
function navOf(project: Project, build: Build, attempt: CaptureAttempt): NavConfig {
  const urls = attemptUrls();
  return {
    active: "builds",
    projectSlug: project.slug,
    projectName: project.name,
    trail: [
      {
        label: `${build.gitBranch} · ${build.gitSha.slice(0, 7)}`,
        href: urls.build(project.slug, build.id),
      },
      { label: "Attempts", href: urls.attempts(project.slug, build.id) },
      { label: `Attempt ${attempt.attemptNo}` },
    ],
  };
}

/** One capture attempt: its facts, its error and its log. Null when the attempt does not exist. */
export async function renderAttemptPage(
  project: Project,
  build: Build,
  attemptNo: number,
  filter: LogFilter = "all",
): Promise<RenderedContent | null> {
  const { db } = getStore();
  const all = await new CaptureAttemptModel(db).listByBuild(build.id);
  const attempt = all.find((item) => item.attemptNo === attemptNo);
  if (!attempt) {
    return null;
  }
  const lines = await new CaptureLogModel(db).listByAttempt(attempt.id);
  return (
    <DocumentLayout
      title={`Attempt ${attempt.attemptNo} · ${project.name}`}
      nav={navOf(project, build, attempt)}
    >
      <PageHeader
        title={`Attempt ${attempt.attemptNo}`}
        meta={<Badge tone={statusTone(attempt.status)}>{statusLabel(attempt.status)}</Badge>}
        actions={<Neighbours project={project} build={build} attemptNo={attemptNo} all={all} />}
      />
      <VStack>
        <DefinitionList items={attemptFacts(attempt)} />
        {attempt.error ? (
          <Alert tone="danger" title="This attempt failed">
            <pre>{attempt.error}</pre>
          </Alert>
        ) : null}
        <LogSection
          project={project}
          build={build}
          attempt={attempt}
          lines={lines}
          filter={filter}
        />
      </VStack>
    </DocumentLayout>
  );
}
