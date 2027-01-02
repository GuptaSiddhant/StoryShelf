import { MIGRATION_NOTICE_DAYS } from "@storyshelf/core/models";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import { Alert } from "../ui/components.tsx";

const urls = createUrlBuilder("/");

/** A project whose baselines recently migrated to a new capture environment. */
export interface MigratedProject {
  name: string;
  slug: string;
  snapshots: number;
  latestBuildId: string;
}

/**
 * Site admins only: which projects an upgrade of the browser, fonts or host migrated (ADR 0038). It
 * names several projects at once, so it never appears on a project's own pages.
 */
export function EnvironmentMigrationsNotice(props: {
  projects: readonly MigratedProject[] | undefined;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const { projects } = props;
  if (projects === undefined || projects.length === 0) {
    return null;
  }
  return (
    <Alert tone="info" title="Baselines migrated to a new capture environment">
      In the last {MIGRATION_NOTICE_DAYS} days, default-branch builds replaced baselines without
      review because the capture environment changed:{" "}
      {projects.map((project, index): HtmlEscapedString | Promise<HtmlEscapedString> => (
        <span key={project.slug}>
          {index > 0 ? ", " : ""}
          <a href={urls.buildDiff(project.slug, project.latestBuildId)}>{project.name}</a> (
          {project.snapshots} {project.snapshots === 1 ? "snapshot" : "snapshots"})
        </span>
      ))}
      . Only captured stories migrate, so a project can hold baselines of both environments.
    </Alert>
  );
}
