import { z } from "@hono/zod-openapi";
import {
  ReferenceGenerationConflict,
  type DatabaseAdapter,
} from "@storyshelf/core/adapter/database";
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import { emitWebhookEvent } from "@storyshelf/core/adapter/webhook-events";
import { snapshotEnvironment } from "@storyshelf/core/capture";
import {
  BaselineApprovalConflict,
  BaselineModel,
  BaselineWriteConflict,
} from "@storyshelf/core/models";
import { BuildModel } from "@storyshelf/core/models";
import { LabelModel } from "@storyshelf/core/models";
import { ProjectModel } from "@storyshelf/core/models";
import { SnapshotModel } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";
import type { Build, Snapshot } from "@storyshelf/core/schema";
import { type BuildStatus, type ProjectRole, BUILD_STATUSES } from "@storyshelf/core/types";
import { HTTPException } from "hono/http-exception";
import { Readable, Transform } from "node:stream";
import type { ReadableStream as NodeWebStream } from "node:stream/web";
import { credentialKeys } from "../credential-keys.ts";
import { requestBuildState } from "../git-status.ts";
import { notifyProject } from "../notify.ts";
import { getStore } from "../store.ts";
import { assertBaselineCurrent, baselineChanged } from "./baseline-guard.ts";
import { supersedeOlderBuilds } from "./build-supersede.ts";
import { notFound } from "./helpers.ts";
/** A skipped build of this commit left by a lost response was replaced in the same transaction. */
async function requestReplacedStates(replaced: readonly { id: string }[]): Promise<void> {
  // ADR 0044, decision 4: its state is requested again once the new build is committed.
  for (const skipped of replaced) {
    // oxlint-disable-next-line no-await-in-loop -- a handful of rows at most
    await requestBuildState(skipped.id);
  }
}

/** Fire the `build:created` webhook and notify the project's channels. */
async function announceBuildCreated(
  project: Project,
  buildId: string,
  meta: BuildCreateMetadata,
): Promise<void> {
  const { db, config } = getStore();
  const payload = {
    buildId,
    gitSha: meta.gitSha,
    gitBranch: meta.gitBranch,
    authorEmail: meta.authorEmail,
    authorName: meta.authorName,
    message: meta.message,
  };
  await emitWebhookEvent(
    db,
    { webhooks: getStore().db.tables.webhooks },
    project.id,
    "build:created",
    payload,
    credentialKeys(config),
  );
  await notifyProject(project, "build:created", payload, `/builds/${buildId}`);
}

/** Insert the build, superseding a skipped build of the same commit left by a lost response. */
async function insertBuild(project: Project, meta: BuildCreateMetadata): Promise<Build> {
  const { db } = getStore();
  if (!meta.gitSha || !meta.gitBranch) {
    throw new HTTPException(400, {
      message: "gitSha and gitBranch are required (revision SHA and baseline namespace)",
    });
  }
  const { build, replaced } = await new BuildModel(db).createSuperseding(project.id, {
    gitSha: meta.gitSha,
    gitBranch: meta.gitBranch,
    isDefault: meta.gitBranch === project.gitDefaultBranch,
    authorEmail: meta.authorEmail,
    authorName: meta.authorName,
    message: meta.message,
    affectedOnly: meta.affectedOnly,
    baselineSha: await resolveBaselineSha(db, project.id, meta.gitBranch, meta.gitSha),
  });
  await requestReplacedStates(replaced);
  return build;
}

/**
 * Create a build record with labels and the `build:created` webhook.
 * Shared by the build-creation route.
 */
export async function createBuildRecord(
  project: Project,
  meta: BuildCreateMetadata,
): Promise<Build> {
  const build = await insertBuild(project, meta);
  if (meta.labels && meta.labels.length > 0) {
    await attachLabels(getStore().db, project.id, build.id, meta.labels);
  }
  await announceBuildCreated(project, build.id, meta);
  await requestBuildState(build.id);
  await supersedeOlderBuilds(project, build, meta.supersedes, announceBuildStatus);
  return build;
}

/**
 * Stream a raw request body into storage with a byte cap, counting the bytes as they pass (a
 * chunked upload has no `Content-Length`). Resolves to the bytes stored.
 * Throws 400 for a missing body, 413 once `maxBytes` is exceeded.
 */
export async function storeUploadStream(
  storage: StorageAdapter,
  path: string,
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<number> {
  if (!body) {
    throw new HTTPException(400, { message: "Missing request body" });
  }
  const { limiter, bytesSeen } = byteLimiter(maxBytes);
  try {
    const nodeBody = Readable.fromWeb(body as unknown as NodeWebStream);
    await storage.writeStream(path, nodeBody.pipe(limiter));
    return bytesSeen();
  } catch (error) {
    if (bytesSeen() > maxBytes) {
      throw new HTTPException(413, { message: "Upload exceeds size limit" });
    }
    throw error;
  }
}

/** A pass-through stream that counts its bytes and fails once more than `maxBytes` pass. */
function byteLimiter(maxBytes: number): { limiter: Transform; bytesSeen: () => number } {
  let seen = 0;
  const limiter = new Transform({
    transform(
      chunk: Buffer,
      _encoding: string,
      callback: (error?: Error | null, data?: Buffer) => void,
    ): void {
      seen += chunk.length;
      if (seen > maxBytes) {
        callback(new Error(`Upload exceeds ${maxBytes} byte limit`));
      } else {
        callback(null, chunk);
      }
    },
  });
  return { limiter, bytesSeen: () => seen };
}

/** Query filters accepted by the build list endpoint. */
export const buildListQuery = z.object({
  status: z.enum(BUILD_STATUSES).optional(),
  branch: z.string().optional(),
  labelKey: z.string().optional(),
  labelValue: z.string().optional(),
});

/** Fetch a build scoped to its project, throwing 404 when it does not belong. */
export async function buildForProject(projectId: string, buildId: string): Promise<Build> {
  const build = await new BuildModel(getStore().db).get(buildId);
  if (!build || build.projectId !== projectId) {
    notFound("Build not found");
  }
  return build;
}

/**
 * A skipped build repeats its source's outcome and nothing moves it (ADR 0044, decision 7): a
 * verdict, retry, cancel, re-diff or promotion answers 409 so the caller learns to act on the source.
 */
export function assertNotSkipped(build: { status: BuildStatus }, action: string): void {
  if (build.status === "skipped") {
    throw new HTTPException(409, {
      message: `A skipped build cannot be ${action}; act on the build it repeats`,
    });
  }
}

/** Fetch a snapshot scoped to its build, throwing 404 when it does not belong. */
export async function snapshotForBuild(
  build: { id: string },
  snapshotId: string,
): Promise<Snapshot> {
  const snapshot = await new SnapshotModel(getStore().db).get(snapshotId);
  if (!snapshot || snapshot.buildId !== build.id) {
    notFound("Snapshot not found");
  }
  return snapshot;
}

/** Roll snapshot statuses up into the build's review status. */
function rollupStatus(snapshots: Snapshot[]): "reviewing" | "rejected" | "approved" {
  if (snapshots.some((s) => s.status === "new" || s.status === "changed")) {
    return "reviewing";
  }
  return snapshots.some((s) => s.status === "rejected") ? "rejected" : "approved";
}

/** Recompute a build's counts and roll its status up from its snapshots. */
export async function refreshBuild(buildId: string): Promise<void> {
  const { db } = getStore();
  await new BuildModel(db).updateCounts(buildId);
  const snapshots = await new SnapshotModel(db).listByBuild(buildId);
  const status = rollupStatus(snapshots);
  // The lifecycle table decides whether the build may move (a cancelled build is terminal: its
  // snapshots may still be touched, but no verdict is announced).
  const written = await new BuildModel(db).setStatus(buildId, status);
  if (written.status !== status) return;
  await announceBuildStatus(buildId, status, { snapshotCount: snapshots.length });
}

/**
 * Tell the world a build reached `status`: its git channels, the `build:<status>` webhook and the
 * project's notification channels. Every route that moves a build to a decided status ends here.
 */
export async function announceBuildStatus(
  buildId: string,
  status: BuildStatus,
  extra: { snapshotCount?: number; reason?: string } = {},
): Promise<void> {
  const { db, config } = getStore();
  const build = await new BuildModel(db).get(buildId);
  if (!build) return;
  await requestBuildState(buildId);
  const payload = { buildId, status, ...extra };
  await emitWebhookEvent(
    db,
    { webhooks: getStore().db.tables.webhooks },
    build.projectId,
    `build:${status}`,
    payload,
    credentialKeys(config),
  );
  const project = await new ProjectModel(db).get(build.projectId);
  if (!project) return;
  await notifyProject(project, `build:${status}`, payload, `/builds/${buildId}`);
}

/** The snapshot, its project and its build, refusing a skipped or cancelled build (404/409). */
async function loadApprovable(
  snapshotId: string,
): Promise<{ snapshot: Snapshot; project: Project; build: Build }> {
  const { db } = getStore();
  const snapshot = await new SnapshotModel(db).get(snapshotId);
  if (!snapshot) {
    notFound("Snapshot not found");
  }
  const project = await new ProjectModel(db).get(snapshot.projectId);
  const build = await new BuildModel(db).get(snapshot.buildId);
  if (!project || !build) {
    notFound("Project or build not found");
  }
  assertReviewable(build);
  return { snapshot, project, build };
}

/** A skipped build repeats its source and a cancelled one is terminal: neither is reviewed (409). */
function assertReviewable(build: Build): void {
  assertNotSkipped(build, "reviewed");
  if (build.status === "cancelled") {
    throw new HTTPException(409, { message: "The build was cancelled; retry it to review it" });
  }
}

/** Write the snapshot's baseline; a conflict with a concurrent write is a 409. */
async function upsertBaseline(
  baselines: BaselineModel,
  { snapshot, build }: { snapshot: Snapshot; build: Build },
  userId: string | null,
  force: boolean,
): Promise<void> {
  const { db } = getStore();
  const { infraHash, fingerprint } = snapshotEnvironment(snapshot);
  try {
    await baselines.upsert(
      snapshot.projectId,
      snapshot.storyId,
      snapshot.viewportName,
      build.gitBranch,
      snapshot.id,
      snapshot.screenshotPath,
      infraHash,
      {
        fingerprint,
        browser: snapshot.browser,
        mode: snapshot.mode,
        approval: db.buildReferenceLifecycle
          ? { snapshot, reviewedBy: userId, force, branch: build.gitBranch }
          : undefined,
      },
    );
  } catch (error) {
    if (error instanceof BaselineWriteConflict || error instanceof ReferenceGenerationConflict) {
      if (error instanceof BaselineApprovalConflict && error.driftStatus)
        throw baselineChanged(snapshot.id, error.driftStatus);
      throw new HTTPException(409, { message: error.message });
    }
    throw error;
  }
}

/**
 * Approve a snapshot, promote its screenshot to baseline, and refresh the build.
 * Refuses with 409 when the baseline changed since the diff, unless `force` is set.
 * Bulk callers pass `deferRefresh` and call {@link refreshBuild} once, so the build's
 * outcome (and its git status) is announced a single time.
 */
export async function approveSnapshot(
  snapshotId: string,
  userId: string | null,
  options: { force?: boolean; deferRefresh?: boolean } = {},
): Promise<void> {
  const { db } = getStore();
  const loaded = await loadApprovable(snapshotId);
  const { snapshot, project, build } = loaded;
  const force = options.force ?? false;
  await assertBaselineCurrent(project, build, snapshot, force);
  if (!db.buildReferenceLifecycle)
    await new SnapshotModel(db).review(snapshotId, "approved", userId);
  const hadPrior = await promoteBaseline(loaded, userId, force);
  await notifyBaselineApproved(project, snapshot, build, hadPrior);
  if (!options.deferRefresh) {
    await refreshBuild(build.id);
  }
}

/** Promote the snapshot's screenshot to its baseline; resolves whether a baseline already existed. */
async function promoteBaseline(
  loaded: { snapshot: Snapshot; project: Project; build: Build },
  userId: string | null,
  force: boolean,
): Promise<boolean> {
  const { db, config } = getStore();
  const { snapshot, project, build } = loaded;
  const baselines = new BaselineModel(db, undefined, getStore().storage, credentialKeys(config));
  const prior = await baselines.getFor(
    project.id,
    snapshot.storyId,
    snapshot.viewportName,
    build.gitBranch,
    snapshot.browser,
  );
  await upsertBaseline(baselines, loaded, userId, force);
  return Boolean(prior);
}

/** Tell the project's channels a baseline was created or updated by an approval. */
async function notifyBaselineApproved(
  project: Project,
  snapshot: Snapshot,
  build: Build,
  hadPrior: boolean,
): Promise<void> {
  await notifyProject(
    project,
    hadPrior ? "baseline:updated" : "baseline:created",
    {
      storyId: snapshot.storyId,
      viewport: snapshot.viewportName,
      browser: snapshot.browser ?? "chromium",
      branch: build.gitBranch,
      snapshotId: snapshot.id,
      buildId: build.id,
    },
    `/builds/${build.id}`,
  );
}

/** Roles permitted to view builds, snapshots, and comments. */
export const VIEW_ROLES: readonly ProjectRole[] = ["viewer", "developer", "approver", "admin"];
/** Roles permitted to upload builds and write comments. */
export const DEVELOPER_ROLES: readonly ProjectRole[] = ["developer", "approver", "admin"];
/** Roles permitted to approve or reject snapshots and delete builds. */
export const APPROVER_ROLES: readonly ProjectRole[] = ["approver", "admin"];

/** Labels on a build, validated the same way on normal and skipped creation. */
export const buildLabelsSchema = z.array(z.object({ key: z.string().min(1), value: z.string() }));

/**
 * A commit id: 7 to 64 hex characters, or the `local-<hex>` identity the CLI synthesizes without
 * git. It is written into comments and check runs, so nothing else is accepted (#1268).
 */
export const gitShaSchema = z
  .string()
  .regex(/^(?:[0-9a-fA-F]{7,64}|local-[0-9a-fA-F]{1,64})$/u, "gitSha must be a hex commit id");

/** JSON input schema for creating a build before streaming its bundle. */
export const buildCreateJsonSchema = z
  .object({
    gitSha: gitShaSchema,
    gitBranch: z.string().min(1),
    authorEmail: z.string().optional(),
    authorName: z.string().optional(),
    message: z.string().optional(),
    affectedOnly: z.boolean().optional(),
    labels: buildLabelsSchema.optional(),
    /** In-flight builds of this branch the CLI judged older (ADR 0045); the server re-checks each. */
    supersedes: z.array(z.string().min(1)).max(50).optional(),
  })
  .openapi("BuildCreate");

/** Metadata accepted by either build-creation route. */
export interface BuildCreateMetadata {
  gitSha: string;
  gitBranch: string;
  authorEmail?: string;
  authorName?: string;
  message?: string;
  affectedOnly?: boolean;
  labels?: { key: string; value: string }[];
  supersedes?: string[];
}

/**
 * The revision affected capture compares against: the newest earlier build on the branch whose
 * outcome reached the baselines, or null (a full capture) when there is none.
 */
async function resolveBaselineSha(
  db: DatabaseAdapter,
  projectId: string,
  branch: string,
  sha: string,
): Promise<string | null> {
  const build = await new BuildModel(db).newestComparableBuild(projectId, branch, sha);
  return build?.gitSha ?? null;
}

/* oxlint-disable eslint/no-await-in-loop -- label attach is intentionally sequential */
export async function attachLabels(
  db: DatabaseAdapter,
  projectId: string,
  buildId: string,
  labels: { key: string; value: string }[],
): Promise<void> {
  const models = new LabelModel(db);
  const attached = new Set(
    (await models.listForBuild(buildId)).map((label) => `${label.typeKey}\u0000${label.value}`),
  );
  for (const { key, value } of labels) {
    if (attached.has(`${key}\u0000${value}`)) continue;
    const existing = await models.getType(projectId, key);
    if (!existing) {
      await models.createType(projectId, { key, name: key });
    }
    await models.attach(projectId, buildId, key, value);
  }
}
/* oxlint-enable eslint/no-await-in-loop */
