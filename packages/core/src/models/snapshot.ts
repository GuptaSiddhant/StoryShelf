/** Snapshot records for captured stories within a build. */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Table } from "drizzle-orm";
import { DEFAULT_BROWSER } from "../adapters/capture-runner.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { columnsExcept } from "../adapters/database.ts";
import type { Snapshot } from "../schema/snapshot.ts";
import type { SnapshotStatus } from "../types.ts";
import { ulid } from "../utils/ulid.ts";
import { col } from "./columns.ts";
import { CommentModel } from "./comment.ts";
import type { JobHold } from "./job-hold.ts";

/** Tables required by {@link SnapshotModel}. */
export interface SnapshotTables {
  snapshots: Table;
}

/** Snapshot columns declared optional, the ones a list may leave out without breaking the row type. */
export type OptionalSnapshotKey = {
  [K in keyof Snapshot]-?: object extends Pick<Snapshot, K> ? K : never;
}[keyof Snapshot];

/** Creation fields about the build the snapshot came from and the engine that rendered it. */
function snapshotSourceFields(
  input: SnapshotCreateInput,
  buildId: string,
): Pick<
  Snapshot,
  | "infraHash"
  | "envChange"
  | "inherited"
  | "sourceBuildId"
  | "mode"
  | "browser"
  | "durationMs"
  | "a11yViolations"
  | "unstable"
> {
  return {
    infraHash: input.infraHash ?? null,
    envChange: input.envChange ?? null,
    inherited: input.inherited ?? false,
    sourceBuildId: input.inherited ? (input.sourceBuildId ?? null) : buildId,
    mode: input.mode ?? null,
    browser: input.browser ?? DEFAULT_BROWSER,
    durationMs: input.durationMs ?? null,
    a11yViolations: input.a11yViolations ?? null,
    unstable: null,
  };
}

/** Creation fields about the comparison against a baseline. */
function snapshotComparisonFields(
  input: SnapshotCreateInput,
): Pick<
  Snapshot,
  | "comparisonImagePath"
  | "comparisonMetadata"
  | "baselineId"
  | "baselineVersion"
  | "status"
  | "diffPath"
  | "diffPixels"
  | "diffRatio"
  | "diffPassed"
> {
  return {
    comparisonImagePath: input.comparisonImagePath ?? null,
    comparisonMetadata: input.comparisonMetadata ?? null,
    baselineId: input.baselineId ?? null,
    baselineVersion: input.baselineVersion ?? null,
    status: input.status ?? "pending",
    diffPath: input.diffPath ?? null,
    diffPixels: input.diffPixels ?? null,
    diffRatio: input.diffRatio ?? null,
    diffPassed: input.diffPassed ?? null,
  };
}

/** A snapshot row without its axe findings, as {@link SnapshotModel.listByBuildSummary} returns it. */
export type SnapshotSummary = Omit<Snapshot, "a11yViolations">;

/** Data operations for snapshot records. */
export class SnapshotModel {
  private readonly tables: SnapshotTables;
  private readonly db: DatabaseAdapter;
  private readonly hold: JobHold | undefined;

  /**
   * @param db - Database adapter.
   * @param tables - Table handles.
   * @param hold - The running job's hold; its updates and deletes then apply only while it lasts.
   */
  constructor(db: DatabaseAdapter, tables?: SnapshotTables, hold?: JobHold) {
    this.db = db;
    this.hold = hold;
    this.tables = tables ?? { snapshots: db.tables.snapshots };
  }

  /**
   * Create a snapshot for a story within a build.
   *
   * @param projectId - Project ID.
   * @param buildId - Build ID.
   * @param input - Snapshot creation input.
   * @returns The created snapshot.
   *
   * With a hold (#1192), which an insert cannot carry: the lease is read after the insert, once per
   * story, and a run that lost it removes its own row and stops. A row such a run left in the way of
   * the holder's is replaced.
   */
  async create(projectId: string, buildId: string, input: SnapshotCreateInput): Promise<Snapshot> {
    const { hold } = this;
    if (hold === undefined) return await this.#insert(projectId, buildId, input);
    const row = await this.#insert(projectId, buildId, input).catch(async (error: unknown) => {
      await this.#clearTheWay(hold, buildId, input, error);
      return await this.#insert(projectId, buildId, input);
    });
    try {
      await hold.checkOnce(`snapshot:${input.storyId}`);
    } catch (error) {
      await this.db.remove(this.tables.snapshots, row.id);
      throw error;
    }
    return row;
  }

  /** Remove the row that made an insert fail; rethrows `error` when there is none, and only for the holder. */
  async #clearTheWay(
    hold: JobHold,
    buildId: string,
    input: SnapshotCreateInput,
    error: unknown,
  ): Promise<void> {
    const { snapshots } = this.tables;
    const [row] = (await this.db.list(snapshots, {
      where: and(
        eq(col(snapshots, "buildId"), buildId),
        eq(col(snapshots, "storyId"), input.storyId),
        eq(col(snapshots, "viewportName"), input.viewportName),
        eq(col(snapshots, "browser"), input.browser ?? DEFAULT_BROWSER),
      ),
      limit: 1,
    })) as unknown as Snapshot[];
    if (row === undefined) throw error;
    await hold.check();
    await this.#removeAll([row]);
  }

  async #insert(projectId: string, buildId: string, input: SnapshotCreateInput): Promise<Snapshot> {
    const now = new Date().toISOString();
    return (await this.db.insert(this.tables.snapshots, {
      id: ulid(),
      projectId,
      buildId,
      storyId: input.storyId,
      storyName: input.storyName,
      storyTitle: input.storyTitle,
      storyImportPath: input.storyImportPath,
      designUrl: input.designUrl ?? null,
      viewportName: input.viewportName,
      viewportWidth: input.viewportWidth,
      viewportHeight: input.viewportHeight,
      screenshotPath: input.screenshotPath,
      ...snapshotSourceFields(input, buildId),
      ...snapshotComparisonFields(input),
      createdAt: now,
      updatedAt: now,
    })) as unknown as Snapshot;
  }

  /**
   * Delete the rendered snapshots a shard is about to write again: rows of `(story, engine)` pairs
   * in `work`, so a rerun starts from a clean slate instead of colliding with rows an earlier,
   * interrupted run left behind. Inherited rows are kept: the plan wrote them, for engines or
   * viewports this shard does not render.
   */
  async removeRendered(
    buildId: string,
    work: readonly { browser: string; storyIds: ReadonlySet<string> }[],
  ): Promise<number> {
    const doomed = (await this.listByBuild(buildId)).filter(
      (row) =>
        !row.inherited &&
        work.some(
          (engine) =>
            engine.browser === (row.browser ?? DEFAULT_BROWSER) && engine.storyIds.has(row.storyId),
        ),
    );
    await this.hold?.check();
    await this.#removeAll(doomed);
    return doomed.length;
  }

  /**
   * Delete every snapshot of a build: a new run of it starts clean. With a hold, the rows are read
   * before the lease, so each one was stored while this run still held the job: a later attempt that
   * takes over after the check cannot lose a row here.
   */
  async removeForBuild(buildId: string): Promise<number> {
    const doomed = await this.listByBuild(buildId);
    await this.hold?.check();
    await this.#removeAll(doomed);
    return doomed.length;
  }

  /** Comments on a removed snapshot would be deleted with it, so they move to its story first. */
  async #removeAll(rows: readonly Snapshot[]): Promise<void> {
    await new CommentModel(this.db).moveToStories(rows);
    await Promise.all(
      rows.map(async (row) => {
        await this.db.remove(this.tables.snapshots, row.id);
      }),
    );
  }

  /**
   * Milliseconds each story cost on one build, summed over its viewports and engines. Stories the
   * renderer did not time are left out, so an empty map means this build carries no timings.
   */
  async durationsByStory(buildId: string): Promise<Map<string, number>> {
    const totals = new Map<string, number>();
    for (const row of await this.listByBuildSummary(buildId)) {
      if (typeof row.durationMs === "number") {
        totals.set(row.storyId, (totals.get(row.storyId) ?? 0) + row.durationMs);
      }
    }
    return totals;
  }

  /** List all snapshots belonging to a build. */
  async listByBuild(buildId: string): Promise<Snapshot[]> {
    return (await this.db.list(this.tables.snapshots, {
      where: eq(col(this.tables.snapshots, "buildId"), buildId),
    })) as unknown as Snapshot[];
  }

  /**
   * Snapshots of a build without the axe findings (`a11yViolations`), for a caller that never reads
   * them. Prefer it over {@link listByBuild} on list paths: the column is a large JSON text.
   */
  async listByBuildSummary(buildId: string): Promise<SnapshotSummary[]> {
    return (await this.db.list(this.tables.snapshots, {
      where: eq(col(this.tables.snapshots, "buildId"), buildId),
      columns: columnsExcept(this.tables.snapshots, "a11yViolations"),
    })) as unknown as SnapshotSummary[];
  }

  /**
   * A build's snapshots with only `columns` read (plus `id`): for a list path that needs a few
   * fields, so the JSON columns are never loaded to be thrown away.
   */
  async listByBuildPick<K extends keyof Snapshot>(
    buildId: string,
    columns: readonly K[],
  ): Promise<Pick<Snapshot, K | "id">[]> {
    return (await this.db.list(this.tables.snapshots, {
      where: eq(col(this.tables.snapshots, "buildId"), buildId),
      columns,
    })) as unknown as Pick<Snapshot, K | "id">[];
  }

  /**
   * A build's snapshots without the `omit` columns, for a list path that never reads them. Only
   * optional columns can be left out, so the rows stay assignable to {@link Snapshot}.
   */
  async listByBuildOmitting<K extends OptionalSnapshotKey>(
    buildId: string,
    ...omit: readonly K[]
  ): Promise<Omit<Snapshot, K>[]> {
    return (await this.db.list(this.tables.snapshots, {
      where: eq(col(this.tables.snapshots, "buildId"), buildId),
      columns: columnsExcept(this.tables.snapshots, ...omit),
    })) as unknown as Omit<Snapshot, K>[];
  }

  /**
   * The full rows (axe findings included) of some snapshots of one build, for a caller that read
   * the list through {@link listByBuildSummary} and renders only these in detail. Ids of another
   * build are left out; no ids is no query.
   */
  async listByIds(buildId: string, ids: readonly string[]): Promise<Snapshot[]> {
    if (ids.length === 0) {
      return [];
    }
    return (await this.db.list(this.tables.snapshots, {
      where: and(
        eq(col(this.tables.snapshots, "buildId"), buildId),
        inArray(col(this.tables.snapshots, "id"), [...ids]),
      ),
    })) as unknown as Snapshot[];
  }

  /**
   * Every snapshot of a story file across the project's builds. Index paths are
   * stored raw (`./src/A.stories.tsx`), so both spellings of `importPath` match.
   */
  async listByImportPath(projectId: string, importPath: string): Promise<Snapshot[]> {
    const bare = importPath.replace(/^(?:\.\/)+/u, "");
    return (await this.db.list(this.tables.snapshots, {
      where: and(
        eq(col(this.tables.snapshots, "projectId"), projectId),
        inArray(col(this.tables.snapshots, "storyImportPath"), [bare, `./${bare}`]),
      ),
    })) as unknown as Snapshot[];
  }

  /**
   * The latest snapshot of the same story, mode (viewport) and target (engine) on an earlier build
   * of `branch`: one bounded query (`LIMIT 1`), the build join done as a subquery. A build counts
   * when it was created before `before` and is neither `failed` nor `cancelled`. Null when the
   * story is new on the branch.
   */
  async latestEarlierOnBranch(
    selected: Pick<Snapshot, "projectId" | "storyId" | "viewportName" | "browser">,
    branch: string,
    before: string,
  ): Promise<Snapshot | null> {
    const { snapshots } = this.tables;
    const { builds } = this.db.tables;
    const [row] = (await this.db.list(snapshots, {
      where: and(
        eq(col(snapshots, "projectId"), selected.projectId),
        eq(col(snapshots, "storyId"), selected.storyId),
        eq(col(snapshots, "viewportName"), selected.viewportName),
        eq(col(snapshots, "browser"), selected.browser ?? DEFAULT_BROWSER),
        sql`${col(snapshots, "buildId")} IN (SELECT ${col(builds, "id")} FROM ${builds} WHERE ${col(builds, "projectId")} = ${selected.projectId} AND ${col(builds, "gitBranch")} = ${branch} AND ${col(builds, "createdAt")} < ${before} AND ${col(builds, "status")} NOT IN ('failed', 'cancelled'))`,
      ),
      orderBy: sql`(SELECT ${col(builds, "createdAt")} FROM ${builds} WHERE ${col(builds, "id")} = ${col(snapshots, "buildId")}) DESC`,
      limit: 1,
    })) as unknown as Snapshot[];
    return row ?? null;
  }

  /** Fetch a snapshot by id, or null if not found. */
  async get(id: string): Promise<Snapshot | null> {
    return (await this.db.get(this.tables.snapshots, id)) as unknown as Snapshot | null;
  }

  /** Update mutable fields of a snapshot. */
  async update(id: string, patch: Partial<Snapshot>): Promise<Snapshot> {
    const values = { ...patch, updatedAt: new Date().toISOString() };
    const { snapshots } = this.tables;
    return (await (this.hold === undefined
      ? this.db.update(snapshots, id, values)
      : this.db.updateWhere(snapshots, id, values, this.hold.isMine()))) as unknown as Snapshot;
  }

  /** Set the status of a snapshot. */
  async setStatus(id: string, status: SnapshotStatus): Promise<Snapshot> {
    return await this.update(id, { status });
  }

  /** Record a reviewer's decision on a snapshot. */
  async review(id: string, status: SnapshotStatus, userId: string | null): Promise<Snapshot> {
    return await this.update(id, {
      status,
      reviewedBy: userId,
      reviewedAt: new Date().toISOString(),
    });
  }
}

/** Input for creating a snapshot. */
export interface SnapshotCreateInput {
  storyId: string;
  storyName: string;
  storyTitle: string;
  storyImportPath?: string;
  /** Figma URL declared by the story (`parameters.design` / `storyshelf.figma`). */
  designUrl?: string | null;
  viewportName: string;
  viewportWidth: number;
  viewportHeight: number;
  screenshotPath: string;
  infraHash?: string | null;
  /** JSON `EnvironmentChange` when accepted as an environment migration. */
  envChange?: string | null;
  inherited?: boolean;
  sourceBuildId?: string | null;
  comparisonImagePath?: string | null;
  comparisonMetadata?: string | null;
  baselineId?: string | null;
  baselineVersion?: string | null;
  /** Resolved mode definition as JSON (display/capture only). */
  mode?: string | null;
  /** Engine the screenshot was captured with (default chromium). */
  browser?: string;
  /** Milliseconds the renderer spent on this capture, when it reported any. */
  durationMs?: number | null;
  /** JSON array of axe violation texts found on this capture; null when none. */
  a11yViolations?: string | null;
  /** Final status when the outcome is known at insert time (default `pending`). */
  status?: SnapshotStatus;
  /** Diff outcome, written with the row so a capture is one insert; a passing diff has no overlay. */
  diffPath?: string | null;
  diffPixels?: number | null;
  diffRatio?: number | null;
  diffPassed?: boolean | null;
}
