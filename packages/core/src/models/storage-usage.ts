/**
 * Read-only storage usage for the admin Storage tab (#1522).
 *
 * Only sizes the database already records are summed: the published Storybook content a project's
 * live builds use (`content_uses.size_bytes`, through `BuildReferenceLifecycle.contentUsage`).
 * Screenshots are content-addressed and shared across snapshots and baselines, and no size is
 * recorded for them, so they are counted (rows) but never weighed. The bucket is never listed.
 */
import { eq, getTableColumns } from "drizzle-orm";
import type { ContentUsage, DatabaseAdapter } from "../adapters/database.ts";
import type { Project } from "../schema/project.ts";
import { col } from "./columns.ts";
import { SiteSettingsModel } from "./site-settings.ts";

/** One project's recorded content weight and its row counts. */
export interface ProjectStorageRow {
  projectId: string;
  name: string;
  slug: string;
  /** Recorded bytes of the project's live published content. */
  bytes: number;
  /** Live blobs with a recorded size. */
  blobs: number;
  /** Live blobs whose size was never recorded ("not measured"). */
  unsized: number;
}

/** Row counts for one project; read only for the rows a page shows. */
export interface ProjectRowCounts {
  builds: number;
  snapshots: number;
  baselines: number;
}

/** Row counts across every project, and the builds being deleted. */
export interface StorageTotals extends ProjectRowCounts {
  deleting: number;
}

const NO_USAGE: ContentUsage = { bytes: 0, blobs: 0, unsized: 0 };

/**
 * Every project's recorded content weight, heaviest first (ties by name). Empty weights when the
 * adapter has no lifecycle capability: `measured` is then false and every number is unknown.
 */
export async function projectStorageRows(
  db: DatabaseAdapter,
  projects: readonly Pick<Project, "id" | "name" | "slug">[],
): Promise<{ measured: boolean; rows: ProjectStorageRow[] }> {
  const lifecycle = db.buildReferenceLifecycle;
  const rows = await Promise.all(
    projects.map(async (project) => {
      const usage = lifecycle ? await lifecycle.contentUsage(project.id) : NO_USAGE;
      return { projectId: project.id, name: project.name, slug: project.slug, ...usage };
    }),
  );
  const sorted = rows.toSorted((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  return { measured: lifecycle !== undefined, rows: sorted };
}

/** The sum of the rows' recorded bytes, blobs and unmeasured blobs. */
export function sumStorage(rows: readonly ProjectStorageRow[]): ContentUsage {
  const total = { ...NO_USAGE };
  for (const row of rows) {
    total.bytes += row.bytes;
    total.blobs += row.blobs;
    total.unsized += row.unsized;
  }
  return total;
}

/** Row counts of one project: builds, snapshots and baselines. Counts only, no storage access. */
export async function projectRowCounts(
  db: DatabaseAdapter,
  projectId: string,
): Promise<ProjectRowCounts> {
  const { builds, snapshots, baselines } = db.tables;
  const [buildCount, snapshotCount, baselineCount] = await Promise.all([
    db.count(builds, eq(col(builds, "projectId"), projectId)),
    db.count(snapshots, eq(col(snapshots, "projectId"), projectId)),
    db.count(baselines, eq(col(baselines, "projectId"), projectId)),
  ]);
  return { builds: buildCount, snapshots: snapshotCount, baselines: baselineCount };
}

/** Row counts across the whole database, plus the builds in the irreversible `deleting` state. */
export async function storageTotals(db: DatabaseAdapter): Promise<StorageTotals> {
  const { builds, snapshots, baselines } = db.tables;
  const [buildCount, snapshotCount, baselineCount, deleting] = await Promise.all([
    db.count(builds),
    db.count(snapshots),
    db.count(baselines),
    // A table without the column (a test double) has nothing in the `deleting` state.
    "retentionState" in getTableColumns(builds)
      ? db.count(builds, eq(col(builds, "retentionState"), "deleting"))
      : Promise.resolve(0),
  ]);
  return { builds: buildCount, snapshots: snapshotCount, baselines: baselineCount, deleting };
}

/** The `site_settings` key of the last purge run. */
export const LAST_PURGE_KEY = "retention.lastPurge";

/** What the last purge run did: when, how it started and what it removed. */
export interface LastPurge {
  at: string;
  trigger: "manual" | "scheduled";
  removedBuilds: number;
}

/** Remember a finished purge run (counts only); a failure to record never fails the purge. */
export async function recordPurgeRun(
  db: DatabaseAdapter,
  run: Omit<LastPurge, "at">,
  now: Date = new Date(),
): Promise<void> {
  const value: LastPurge = { at: now.toISOString(), ...run };
  await new SiteSettingsModel(db).set(LAST_PURGE_KEY, JSON.stringify(value)).catch(() => {});
}

/** The last recorded purge run, or null when none was recorded or the value is unreadable. */
export async function lastPurgeRun(db: DatabaseAdapter): Promise<LastPurge | null> {
  const raw = await new SiteSettingsModel(db).get(LAST_PURGE_KEY);
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<LastPurge>;
    const { at, trigger, removedBuilds } = value;
    if (typeof at !== "string" || typeof removedBuilds !== "number") return null;
    return trigger === "manual" || trigger === "scheduled" ? { at, trigger, removedBuilds } : null;
  } catch {
    return null;
  }
}
