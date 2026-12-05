import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import {
  lastPurgeRun,
  ProjectModel,
  type ProjectStorageRow,
  projectRowCounts,
  projectStorageRows,
  storageTotals,
  sumStorage,
} from "@storyshelf/core/models";
import type { PurgePreview, Retention } from "@storyshelf/core/retention";
import type { AdminStorageView, ProjectUsageRowView } from "./pages/admin-storage.tsx";

/** Projects the first view of the per-project table shows before "Show all". */
export const TOP_PROJECTS = 10;
/** Rows per page of the full per-project list. */
export const PROJECTS_PAGE_SIZE = 25;
/** The build window the manual purge uses when nothing is configured. */
export const DEFAULT_PURGE_TTL_DAYS = 30;

/** What the retention card needs to know about the running server. */
export interface StorageRetentionOptions {
  /** `config.purgeTtlDays`: set means the scheduled purge runs with it. */
  purgeTtlDays: number | undefined;
  /** `config.branchTtlDays`: undefined is the default (30), null turns branch GC off. */
  branchTtlDays: number | null | undefined;
  /** Why a purge cannot run here (no lifecycle capability on a testing or paused database). */
  unavailable: string | null;
}

/** The preview of every project's next purge, added up. */
async function nextPurge(
  db: DatabaseAdapter,
  retention: Pick<Retention, "preview">,
  ttlDays: number,
  branchTtlDays: number | null,
): Promise<PurgePreview> {
  const projects = await new ProjectModel(db).list();
  const previews = await Promise.all(
    // oxlint-disable-next-line typescript/promise-function-async
    projects.map((project) =>
      retention.preview(project, { ttlDays, keepLatestPerBranch: true, branchTtlDays }),
    ),
  );
  return {
    builds: previews.reduce((sum, next) => sum + next.builds, 0),
    pending: previews.reduce((sum, next) => sum + next.pending, 0),
    staleBranches: previews.reduce((sum, next) => sum + next.staleBranches, 0),
  };
}

/** The retention card: the next purge's selection (the purge's own code), the last run, deleting builds. */
async function retentionView(
  db: DatabaseAdapter,
  retention: Pick<Retention, "preview">,
  options: StorageRetentionOptions,
  deleting: number,
): Promise<AdminStorageView["retention"]> {
  const ttlDays = options.purgeTtlDays ?? DEFAULT_PURGE_TTL_DAYS;
  const branchTtlDays = options.branchTtlDays === undefined ? 30 : options.branchTtlDays;
  const base = {
    ttlDays,
    scheduled: options.purgeTtlDays !== undefined,
    last: await lastPurgeRun(db),
    deleting,
  };
  if (options.unavailable !== null) {
    return { ...base, unavailable: options.unavailable, next: null };
  }
  return {
    ...base,
    unavailable: null,
    next: await nextPurge(db, retention, ttlDays, branchTtlDays),
  };
}

/** The project's row with its counts. */
async function withCounts(
  db: DatabaseAdapter,
  row: ProjectStorageRow,
): Promise<ProjectUsageRowView> {
  return Object.assign({}, row, { counts: await projectRowCounts(db, row.projectId) });
}

/** The Storage tab; `page` null shows the top {@link TOP_PROJECTS}, a number pages through all. */
export async function adminStorageView(
  db: DatabaseAdapter,
  retention: Pick<Retention, "preview">,
  page: number | null,
  options: StorageRetentionOptions,
): Promise<AdminStorageView> {
  const projects = await new ProjectModel(db).list();
  const { measured, rows } = await projectStorageRows(db, projects);
  const size = page === null ? TOP_PROJECTS : PROJECTS_PAGE_SIZE;
  const current = page ?? 1;
  const shown = await Promise.all(
    // oxlint-disable-next-line typescript/promise-function-async
    rows.slice((current - 1) * size, current * size).map((row) => withCounts(db, row)),
  );
  const totals = await storageTotals(db);
  return {
    measured,
    totals: { ...sumStorage(rows), ...totals, projects: projects.length },
    projects: {
      total: rows.length,
      rows: shown,
      page: current,
      pageSize: size,
      all: page !== null,
    },
    retention: await retentionView(db, retention, options, totals.deleting),
  };
}

/** The Overview tile: total recorded bytes, the project count and the heaviest project. */
export async function storageSummary(
  db: DatabaseAdapter,
): Promise<{ bytes: number; projects: number; biggest: string | null; measured: boolean }> {
  const projects = await new ProjectModel(db).list();
  const { measured, rows } = await projectStorageRows(db, projects);
  const [top] = rows;
  return {
    bytes: sumStorage(rows).bytes,
    projects: projects.length,
    biggest: top !== undefined && top.bytes > 0 ? top.name : null,
    measured,
  };
}
