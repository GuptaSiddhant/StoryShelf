/** Read-only aggregates behind a project's Activity page: capture time, unstable stories, baseline coverage. */
import type { DatabaseAdapter } from "../adapters/database.ts";
import { BaselineModel } from "./baseline.ts";
import { BuildModel, type BuildSummary } from "./build.ts";
import { CaptureAttemptModel } from "./capture-attempt.ts";
import { SnapshotModel } from "./snapshot.ts";

/** How many of the newest builds the trends look at. */
export const ACTIVITY_BUILD_WINDOW = 30;
/** Days after which a branch whose newest baseline has not moved counts as stale. */
export const STALE_BASELINE_DAYS = 30;
/** How many stories the unstable list shows. */
export const UNSTABLE_STORY_LIMIT = 10;

const DAY_MS = 86_400_000;

const STORY_COLUMNS = [
  "storyId",
  "storyTitle",
  "storyName",
  "storyImportPath",
  "status",
  "unstable",
] as const;

/** The story a snapshot row shows, without the counts. */
function storyOf(row: {
  storyId: string;
  storyTitle: string;
  storyName: string;
  storyImportPath: string | null;
}): Omit<UnstableStory, "count"> {
  return {
    storyId: row.storyId,
    title: row.storyTitle,
    name: row.storyName,
    importPath: row.storyImportPath,
  };
}

/** One build's total capture time. */
export interface CapturePoint {
  buildId: string;
  createdAt: string;
  durationMs: number;
}

/** Capture time over the newest default-branch builds, oldest first. */
export interface CaptureTrend {
  points: CapturePoint[];
  medianMs: number | null;
  latestMs: number | null;
}

/** A story that changed or re-rendered differently in several of the newest builds. */
export interface UnstableStory {
  storyId: string;
  title: string;
  name: string;
  importPath: string | null;
  /** Builds (of the window) in which the story changed or proved unstable. */
  count: number;
}

/** Branches whose baselines have not moved for {@link STALE_BASELINE_DAYS} days. */
export interface StaleBranch {
  branch: string;
  newestAt: string;
  baselines: number;
}

/** Which stories have a baseline on the default branch, and which branches went quiet. */
export interface BaselineCoverage {
  /** Stories of the newest default-branch build with no default-branch baseline. */
  uncovered: { storyId: string; title: string; name: string; importPath: string | null }[];
  /** Stories the newest default-branch build holds; 0 means there is nothing to measure against. */
  stories: number;
  staleBranches: StaleBranch[];
}

/** The median of a list, null when empty. */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? null)
    : Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

/** Branches whose newest baseline is older than the window, oldest first; the default branch is never stale. */
export function staleBranchesOf(
  baselines: readonly { branch: string; updatedAt: string }[],
  defaultBranch: string,
  now: Date,
): StaleBranch[] {
  const byBranch = new Map<string, StaleBranch>();
  for (const { branch, updatedAt } of baselines) {
    const seen = byBranch.get(branch);
    byBranch.set(branch, {
      branch,
      newestAt: seen && seen.newestAt > updatedAt ? seen.newestAt : updatedAt,
      baselines: (seen?.baselines ?? 0) + 1,
    });
  }
  const cutoff = now.getTime() - STALE_BASELINE_DAYS * DAY_MS;
  return [...byBranch.values()]
    .filter((row) => row.branch !== defaultBranch && Date.parse(row.newestAt) < cutoff)
    .toSorted((a, b) => a.newestAt.localeCompare(b.newestAt));
}

/** Aggregate reads for the Activity page; it writes nothing and adds no table. */
export class ProjectActivityModel {
  readonly #builds: BuildModel;
  readonly #snapshots: SnapshotModel;
  readonly #attempts: CaptureAttemptModel;
  readonly #baselines: BaselineModel;

  constructor(db: DatabaseAdapter) {
    this.#builds = new BuildModel(db);
    this.#snapshots = new SnapshotModel(db);
    this.#attempts = new CaptureAttemptModel(db);
    this.#baselines = new BaselineModel(db);
  }

  /** Capture time of the newest default-branch builds: each build's latest attempt, start to finish. */
  async captureTrend(projectId: string, defaultBranch: string): Promise<CaptureTrend> {
    const builds = await this.#builds.listSummary(projectId, {
      branch: defaultBranch,
      limit: ACTIVITY_BUILD_WINDOW,
    });
    const timed = await Promise.all(
      builds.toReversed().map(async (build) => ({
        buildId: build.id,
        createdAt: build.createdAt,
        durationMs: await this.#durationOf(build.id),
      })),
    );
    const points = timed.filter((point): point is CapturePoint => point.durationMs !== null);
    return {
      points,
      medianMs: medianOf(points.map((point) => point.durationMs)),
      latestMs: points.at(-1)?.durationMs ?? null,
    };
  }

  async #durationOf(buildId: string): Promise<number | null> {
    const attempts = await this.#attempts.listByBuild(buildId);
    const finished = attempts.findLast((row) => row.startedAt && row.finishedAt);
    if (!finished?.startedAt || !finished.finishedAt) {
      return null;
    }
    const ms = Date.parse(finished.finishedAt) - Date.parse(finished.startedAt);
    return Number.isNaN(ms) || ms < 0 ? null : ms;
  }

  /** The stories that changed, or rendered differently on a second try, in most of the newest builds. */
  async unstableStories(projectId: string): Promise<UnstableStory[]> {
    const builds = await this.#builds.listSummary(projectId, { limit: ACTIVITY_BUILD_WINDOW });
    const perBuild = await Promise.all(
      builds.map(async (build) => await this.#snapshots.listByBuildPick(build.id, STORY_COLUMNS)),
    );
    const stories = new Map<string, UnstableStory>();
    for (const rows of perBuild) {
      for (const row of rows.filter(
        (item) => item.status === "changed" || item.unstable === true,
      )) {
        const seen = stories.get(row.storyId);
        stories.set(row.storyId, {
          ...storyOf(row),
          count: (seen?.count ?? 0) + 1,
        });
      }
    }
    return [...stories.values()]
      .toSorted((a, b) => b.count - a.count || a.title.localeCompare(b.title))
      .slice(0, UNSTABLE_STORY_LIMIT);
  }

  /** Stories without a default-branch baseline, and the branches whose baselines went stale. */
  async baselineCoverage(
    projectId: string,
    defaultBranch: string,
    now: Date = new Date(),
  ): Promise<BaselineCoverage> {
    const baselines = await this.#baselines.list(projectId);
    const covered = new Set(
      baselines.filter((row) => row.branch === defaultBranch).map((row) => row.storyId),
    );
    const newest = await this.#newestDefaultBuild(projectId, defaultBranch);
    const rows = newest ? await this.#snapshots.listByBuildPick(newest.id, STORY_COLUMNS) : [];
    const bare = new Map(
      rows.filter((row) => !covered.has(row.storyId)).map((row) => [row.storyId, storyOf(row)]),
    );
    return {
      uncovered: [...bare.values()].toSorted((a, b) => a.title.localeCompare(b.title)),
      stories: new Set(rows.map((row) => row.storyId)).size,
      staleBranches: staleBranchesOf(baselines, defaultBranch, now),
    };
  }

  async #newestDefaultBuild(
    projectId: string,
    defaultBranch: string,
  ): Promise<BuildSummary | undefined> {
    const builds = await this.#builds.listSummary(projectId, {
      branch: defaultBranch,
      limit: ACTIVITY_BUILD_WINDOW,
    });
    return builds.find((build) => build.snapshotCount > 0);
  }
}
