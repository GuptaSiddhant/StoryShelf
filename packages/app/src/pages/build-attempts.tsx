import { CaptureAttemptModel } from "@storyshelf/core/models";
import type { Build, CaptureAttempt, Project } from "@storyshelf/core/schema";
import type { HtmlEscapedString } from "hono/utils/html";
import { DocumentLayout, type RenderedContent } from "../shell/document.tsx";
import { getStore } from "../store.ts";
import {
  Badge,
  EmptyState,
  PageHeader,
  Table,
  statusLabel,
  statusTone,
} from "../ui/components.tsx";
import { attemptDurationText } from "./build-attempt-model.ts";
import { attemptUrls } from "./build-attempt.tsx";

function AttemptRow(props: {
  project: Project;
  build: Build;
  attempt: CaptureAttempt;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { project, build, attempt } = props;
  return (
    <tr>
      <td data-label="Attempt">
        <a href={attemptUrls().attempt(project.slug, build.id, attempt.attemptNo)}>
          Attempt {attempt.attemptNo}
        </a>
      </td>
      <td data-label="Status">
        <Badge tone={statusTone(attempt.status)}>{statusLabel(attempt.status)}</Badge>
      </td>
      <td data-label="Duration">{attemptDurationText(attempt) ?? "Not available"}</td>
      <td data-label="Stories">{attempt.storyCount}</td>
      <td data-label="Failed">{attempt.failedCount}</td>
      <td data-label="Request id" class="mono">
        {attempt.reqId ?? "None"}
      </td>
    </tr>
  );
}

/** Every capture attempt of a build, oldest first, or an empty state when it has none. */
export async function renderAttemptsPage(project: Project, build: Build): Promise<RenderedContent> {
  const attempts = await new CaptureAttemptModel(getStore().db).listByBuild(build.id);
  const urls = attemptUrls();
  return (
    <DocumentLayout
      title={`Attempts · ${project.name}`}
      nav={{
        active: "builds",
        projectSlug: project.slug,
        projectName: project.name,
        trail: [
          {
            label: `${build.gitBranch} · ${build.gitSha.slice(0, 7)}`,
            href: urls.build(project.slug, build.id),
          },
          { label: "Attempts" },
        ],
      }}
    >
      <PageHeader title="Capture attempts" />
      {attempts.length === 0 ? (
        <EmptyState
          title="No capture attempts"
          description="This build has not been captured, so there is no log to show."
        />
      ) : (
        <Table label="Capture attempts" stackOnPhone>
          <table>
            <thead>
              <tr>
                <th>Attempt</th>
                <th>Status</th>
                <th>Duration</th>
                <th>Stories</th>
                <th>Failed</th>
                <th>Request id</th>
              </tr>
            </thead>
            <tbody>
              {attempts.map((attempt) => (
                <AttemptRow key={attempt.id} project={project} build={build} attempt={attempt} />
              ))}
            </tbody>
          </table>
        </Table>
      )}
    </DocumentLayout>
  );
}
