import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { DEFAULT_LEASE_MS, exhaustedJobs, queueStats } from "@storyshelf/core/jobs";
import { BuildModel, ProjectModel } from "@storyshelf/core/models";
import { createUrlBuilder } from "@storyshelf/core/urls";
import { redactSecrets } from "@storyshelf/core/utils";
import type { AdminJobsView, ExhaustedRowView, QueueRowView } from "./pages/admin-jobs.tsx";

/** Rows the first view of "ran out of retries" shows before "Show all". */
export const TOP_EXHAUSTED = 10;
/** Rows per page of the full list. */
export const EXHAUSTED_PAGE_SIZE = 25;

/** Seconds a lease lasts: `testing.leaseSeconds`, else the default. */
export function leaseSecsOf(leaseSeconds?: number): number {
  return leaseSeconds ?? DEFAULT_LEASE_MS / 1000;
}

/** Seconds from `at` to `now`, never negative. */
function ageSecs(at: string, now: Date): number {
  return Math.max(0, (now.getTime() - Date.parse(at)) / 1000);
}

/** The queue rows, with ages worked out. Counts only: the Overview tile reads this too. */
export async function queueRows(
  db: DatabaseAdapter,
  now: Date,
  summaryOnly = false,
): Promise<QueueRowView[]> {
  const stats = await queueStats(db, now, { summaryOnly });
  return stats.map((row) => ({
    queue: row.queue,
    queued: row.queued,
    running: row.running,
    oldestAgeSecs: row.oldestQueuedAt === null ? null : ageSecs(row.oldestQueuedAt, now),
    leasesExpired24h: row.leasesExpired24h,
    exhausted24h: row.exhausted24h,
  }));
}

/** The whole Jobs tab; `page` null shows the top {@link TOP_EXHAUSTED}, a number pages through all. */
export async function adminJobsView(
  db: DatabaseAdapter,
  now: Date,
  page: number | null,
  options: { publishedBaseDomain?: string; leaseSeconds?: number } = {},
): Promise<AdminJobsView> {
  const size = page === null ? TOP_EXHAUSTED : EXHAUSTED_PAGE_SIZE;
  const current = page ?? 1;
  const { total, rows } = await exhaustedJobs(db, now, {
    limit: size,
    offset: (current - 1) * size,
  });
  const builds = new BuildModel(db);
  const projects = new Map((await new ProjectModel(db).list()).map((p) => [p.id, p]));
  const urls = createUrlBuilder("/", options.publishedBaseDomain);
  const views: ExhaustedRowView[] = await Promise.all(
    rows.map(async (row) => {
      const build = row.buildId === null ? null : await builds.get(row.buildId);
      const project = build ? projects.get(build.projectId) : undefined;
      return {
        id: row.id,
        project: project ? { name: project.name, slug: project.slug } : null,
        build: build && project ? { id: build.id, href: urls.build(project.slug, build.id) } : null,
        kind: row.kind,
        attempts: row.attempt,
        at: row.finishedAt ?? row.updatedAt,
        error: row.error === null ? null : redactSecrets(row.error),
      };
    }),
  );
  return {
    queues: await queueRows(db, now),
    leaseSecs: leaseSecsOf(options.leaseSeconds),
    exhausted: { total, rows: views, page: current, pageSize: size, all: page !== null },
  };
}

/** The Overview tile's figures: total queued, oldest age, and whether it deserves a warning. */
export async function jobsSummary(
  db: DatabaseAdapter,
  now: Date,
  leaseSeconds?: number,
): Promise<{ queued: number; oldestAgeSecs: number | null; warn: boolean }> {
  const rows = await queueRows(db, now, true);
  const ages = rows.map((row) => row.oldestAgeSecs).filter((age): age is number => age !== null);
  const oldest = ages.length === 0 ? null : Math.max(...ages);
  return {
    queued: rows.reduce((sum, row) => sum + row.queued, 0),
    oldestAgeSecs: oldest,
    warn: (oldest ?? 0) > leaseSecsOf(leaseSeconds) || rows.some((row) => row.exhausted24h > 0),
  };
}
