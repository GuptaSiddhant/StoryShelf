/**
 * How many snapshots migrated their baseline to a new capture environment (ADR 0038), per build and
 * across the instance. Counts only what was captured: a baseline no build captured since the
 * environment changed has not migrated and is not counted.
 */
import { and, desc, eq, gte, inArray, like } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { col } from "./columns.ts";
import { listPages } from "./list-pages.ts";
import { KNOWN_CHANGE_PREFIX } from "./migrated-row.ts";

/** How far back the instance notice looks. */
export const MIGRATION_NOTICE_DAYS = 14;
/** The newest default-branch builds the instance notice reads at most. */
const NOTICE_BUILD_LIMIT = 200;
/** Build ids per query. */
const ID_BATCH = 200;

const DAY_MS = 86_400_000;

/** One project's recent environment migrations. */
export interface ProjectMigrations {
  projectId: string;
  /** Snapshots that migrated, over `builds` builds. */
  snapshots: number;
  builds: number;
  /** The newest build with a migration. */
  latestBuildId: string;
}

interface MigrationBuild {
  id: string;
  projectId: string;
}

/** Migrated snapshots per build, for the default-branch builds among `builds`; absent means none. */
export async function migratedCounts(
  db: DatabaseAdapter,
  builds: readonly { id: string; isDefault: boolean }[],
): Promise<Map<string, number>> {
  // On any other branch a changed environment is compared for review and migrates nothing.
  const ids = builds.filter((build) => build.isDefault).map((build) => build.id);
  const counts = new Map<string, number>();
  const { snapshots } = db.tables;
  for (let start = 0; start < ids.length; start += ID_BATCH) {
    const pages = listPages<{ id: string; buildId: string }>(db, snapshots, {
      where: and(
        inArray(col(snapshots, "buildId"), ids.slice(start, start + ID_BATCH)),
        like(col(snapshots, "envChange"), `${KNOWN_CHANGE_PREFIX}%`),
      ),
      columns: ["buildId"],
    });
    // oxlint-disable-next-line no-await-in-loop -- one batch of builds at a time keeps reads bounded
    for await (const page of pages) {
      for (const row of page) counts.set(row.buildId, (counts.get(row.buildId) ?? 0) + 1);
    }
  }
  return counts;
}

/** Projects with a migration in the last {@link MIGRATION_NOTICE_DAYS} days, most snapshots first. */
export async function recentMigrations(
  db: DatabaseAdapter,
  now: Date = new Date(),
): Promise<ProjectMigrations[]> {
  const { builds } = db.tables;
  const since = new Date(now.getTime() - MIGRATION_NOTICE_DAYS * DAY_MS).toISOString();
  const recent = (await db.list(builds, {
    where: and(eq(col(builds, "isDefault"), true), gte(col(builds, "createdAt"), since)),
    orderBy: desc(col(builds, "createdAt")),
    limit: NOTICE_BUILD_LIMIT,
    columns: ["id", "projectId"],
  })) as unknown as MigrationBuild[];
  const counts = await migratedCounts(
    db,
    recent.map((build) => ({ id: build.id, isDefault: true })),
  );
  return byProject(recent, counts);
}

/** Sum the builds (newest first) by project. */
function byProject(
  builds: readonly MigrationBuild[],
  counts: ReadonlyMap<string, number>,
): ProjectMigrations[] {
  const projects = new Map<string, ProjectMigrations>();
  for (const build of builds) {
    const count = counts.get(build.id) ?? 0;
    if (count > 0) {
      const known = projects.get(build.projectId);
      projects.set(build.projectId, {
        projectId: build.projectId,
        snapshots: (known?.snapshots ?? 0) + count,
        builds: (known?.builds ?? 0) + 1,
        latestBuildId: known?.latestBuildId ?? build.id,
      });
    }
  }
  return [...projects.values()].toSorted((a, b) => b.snapshots - a.snapshots);
}
