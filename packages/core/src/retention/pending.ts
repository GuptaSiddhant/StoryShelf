/**
 * Pending builds nobody finishes (ADR 0013, decision 9; ADR 0009, decision 4). A `pending` build
 * waits for a review verdict, so the terminal-status rule never reaches it; this rule gives it an
 * exit. A pending build is purgeable once its last activity is older than the retention window:
 * the later of its own last update (upload) and its newest comment or verdict. A build superseded
 * by a newer one on its branch, with no attempts, verdicts or comments, has no activity beyond
 * its upload, so it leaves at the same window; the build under review is never cut short.
 */
import { and, eq } from "drizzle-orm";
import type { Table } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { col } from "../models/columns.ts";
import { listPages } from "../models/list-pages.ts";

/** Why a pending build is purgeable. */
export type PendingReason = "superseded" | "idle";

/** A pending build the retention pass may remove. */
export interface PendingCandidate {
  buildId: string;
  reason: PendingReason;
}

/** The columns of a pending build the rule reads; nothing wider is loaded (#1636). */
interface PendingBuild {
  id: string;
  gitBranch: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * The project's pending builds whose last activity (upload, comment or verdict) is before
 * `cutoff`. `capture_attempts` need no check: a build capture worked on leaves `pending`.
 */
export async function pendingCandidates(
  db: DatabaseAdapter,
  projectId: string,
  cutoff: string,
): Promise<PendingCandidate[]> {
  const pending = await listPending(db, projectId);
  if (pending.length === 0) {
    return [];
  }
  const newestOnBranch = await newestCreatedAtPerBranch(db, projectId);
  const found = await Promise.all(
    pending.map(async (build): Promise<PendingCandidate | null> => {
      const activity = await activityOf(db, build);
      if (activity.last >= cutoff) {
        return null;
      }
      const superseded = !activity.touched && hasNewerOnBranch(newestOnBranch, build);
      return { buildId: build.id, reason: superseded ? "superseded" : "idle" };
    }),
  );
  return found.filter((candidate) => candidate !== null);
}

async function listPending(db: DatabaseAdapter, projectId: string): Promise<PendingBuild[]> {
  const builds = db.tables.builds;
  const pending: PendingBuild[] = [];
  const pages = listPages<PendingBuild>(db, builds, {
    where: and(eq(col(builds, "projectId"), projectId), eq(col(builds, "status"), "pending")),
    columns: ["gitBranch", "createdAt", "updatedAt"],
  });
  for await (const page of pages) pending.push(...page);
  return pending;
}

/** The newest `createdAt` per branch over every build of the project, folded a page at a time. */
async function newestCreatedAtPerBranch(
  db: DatabaseAdapter,
  projectId: string,
): Promise<Map<string, string>> {
  const newest = new Map<string, string>();
  const pages = listPages<{ id: string; gitBranch: string; createdAt: string }>(
    db,
    db.tables.builds,
    {
      where: eq(col(db.tables.builds, "projectId"), projectId),
      columns: ["gitBranch", "createdAt"],
    },
  );
  for await (const page of pages) {
    for (const row of page) {
      const current = newest.get(row.gitBranch);
      if (current === undefined || row.createdAt > current)
        newest.set(row.gitBranch, row.createdAt);
    }
  }
  return newest;
}

interface Activity {
  /** Newest of the build's own update, its comments and its verdicts. */
  last: string;
  /** A person commented on or gave a verdict to the build. */
  touched: boolean;
}

async function activityOf(db: DatabaseAdapter, build: PendingBuild): Promise<Activity> {
  const [comments, reviews] = await Promise.all([
    stampsOf(db, db.tables.comments, build.id),
    stampsOf(db, db.tables.buildReviews, build.id),
  ]);
  const stamps = [build.updatedAt, ...comments, ...reviews];
  return {
    last: stamps.toSorted().at(-1) ?? build.updatedAt,
    touched: comments.length > 0 || reviews.length > 0,
  };
}

/** The `createdAt` of each row of `table` for the build; the body text is never read. */
async function stampsOf(db: DatabaseAdapter, table: Table, buildId: string): Promise<string[]> {
  const stamps: string[] = [];
  const pages = listPages<{ id: string; createdAt: string }>(db, table, {
    where: eq(col(table, "buildId"), buildId),
    columns: ["createdAt"],
  });
  for await (const page of pages) stamps.push(...page.map((row) => row.createdAt));
  return stamps;
}

/** Another build of the branch was created after this one (the newest on the branch is later). */
function hasNewerOnBranch(
  newestOnBranch: ReadonlyMap<string, string>,
  build: PendingBuild,
): boolean {
  return (newestOnBranch.get(build.gitBranch) ?? "") > build.createdAt;
}
