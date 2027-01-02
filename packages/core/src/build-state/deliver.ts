/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
import type { BuildStateSource } from "../adapters/notifier/build-state.ts";
/**
 * Delivering a build's state to git channels: read the build now, compute what each channel shows
 * ({@link statusesForBuild}), write it. Reading at delivery time is what makes a retried, delayed
 * or reordered request harmless (ADR 0014, decision 7).
 */
import { channelPrefix, statusesForBuild, writeBuildState } from "../adapters/notifier/index.ts";
import { isStateProvider } from "../adapters/notifier/provider.ts";
import { contentHostSuffix } from "../content-hosts.ts";
import { latestVerdicts } from "../models/build-review-status.ts";
import { BuildReviewModel } from "../models/build-review.ts";
import { BuildModel } from "../models/build.ts";
import { GitRepositoryLinkModel } from "../models/git-repository-link.ts";
import type { JobHold } from "../models/job-hold.ts";
import { isMismatchRow } from "../models/migrated-row.ts";
import { NotificationChannelModel } from "../models/notification-channel.ts";
import { ProjectModel } from "../models/project.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import { publishingOfBuild } from "../publish/published.ts";
import type { Build } from "../schema/build.ts";
import type { Project } from "../schema/project.ts";
import type { Snapshot } from "../schema/snapshot.ts";
import { createUrlBuilder } from "../urls.ts";
import { extrasOf } from "./comment-extras.ts";
import { deliverToLink, linkTargets } from "./link-target.ts";
import type { BuildStateDeps, SkipReason, StateTarget, TargetRef } from "./types.ts";

/**
 * Show the build's current state on one channel or repository link. Throws when the host refuses a
 * status, so the caller can retry; resolves to why nothing was written when the build or channel is
 * gone, or the link does not post.
 *
 * With a `signal`, an aborted one (the attempt's deadline passed, so a redelivery may be running)
 * stops the delivery before the status is written: the build is read again by that redelivery,
 * and an old read must not overwrite what it showed. A request already sent is not recalled. With
 * `hold` (the job's), the job row is read at the same point, which notices a takeover at once.
 */
export async function deliverBuildState(
  deps: BuildStateDeps,
  ids: { buildId: string } & TargetRef,
  signal?: AbortSignal,
  hold?: JobHold,
): Promise<"delivered" | SkipReason> {
  const loaded = await loadBuild(deps, ids.buildId);
  // The origin can disappear between queueing and running (a cleared setting): nothing is shown.
  const origin = loaded === null ? undefined : await deps.publicOrigin();
  if (loaded === null || !origin) {
    return loaded === null ? "no-build" : "no-origin";
  }
  const write = async (target: StateTarget): Promise<void> => {
    await writeTo(deps, loaded, { target, origin, signal, hold });
  };
  return "linkId" in ids
    ? await deliverToLink(deps, loaded, { linkId: ids.linkId, write })
    : await deliverToChannel(deps, loaded, { channelId: ids.channelId, write });
}

/** Write through a per-project channel; resolves to why not when it cannot take part. */
async function deliverToChannel(
  deps: BuildStateDeps,
  loaded: { build: Build; project: Project },
  where: { channelId: string; write: (target: StateTarget) => Promise<void> },
): Promise<"delivered" | SkipReason> {
  const target = await loadTarget(deps, where.channelId, loaded.project.id);
  if (typeof target === "string") {
    return target;
  }
  await where.write(target);
  return "delivered";
}

/** The build and its project, or null when either is gone. */
export async function loadBuild(
  deps: BuildStateDeps,
  buildId: string,
): Promise<{ build: Build; project: Project } | null> {
  const build = await new BuildModel(deps.db).get(buildId);
  const project = build ? await new ProjectModel(deps.db).get(build.projectId) : null;
  return build && project ? { build, project } : null;
}

/** What `target` shows of the build: the statuses, the annotations and the comment. */
async function statesOf(
  deps: BuildStateDeps,
  loaded: { build: Build; project: Project },
  where: { target: StateTarget; origin: string },
): Promise<ReturnType<typeof statusesForBuild>> {
  const { build, project } = loaded;
  const flags = deps.flags(project);
  const snapshots = await snapshotsOf(deps, build, flags.testing);
  const urls = createUrlBuilder(where.origin, contentHostSuffix(deps.config));
  return statusesForBuild({
    build,
    projectSlug: project.slug,
    prefix: channelPrefix(where.target.channel),
    urls,
    flags,
    publishing: await publishingOfBuild({ db: deps.db, storage: deps.storage }, build),
    strictEnvironment: project.strictEnvironment === true,
    source: (await skipSourceOf(deps, build, flags.testing)) ?? undefined,
    approvals: await approvalsOf(deps, build, project),
    changes: snapshots,
    extras: await extrasOf(deps, {
      build,
      project,
      urls,
      testing: flags.testing,
      snapshots,
    }),
    supersededBy: await supersededByOf(deps, build),
    outputs: where.target.link?.outputs,
  });
}

/** Write `target`'s view of the build, linking to `origin`; throws on a refused status. */
export async function writeTo(
  deps: BuildStateDeps,
  loaded: { build: Build; project: Project },
  where: {
    target: StateTarget;
    origin: string;
    signal?: AbortSignal | undefined;
    hold?: JobHold | undefined;
  },
): Promise<void> {
  const { build } = loaded;
  const { target } = where;
  const states = await statesOf(deps, loaded, where);
  if (states.statuses.length === 0) {
    deps.logger.info({ buildId: build.id }, "no commit to show a state on");
    return;
  }
  // The last checkpoint before the host is told: the reads above may have outlived the attempt.
  await where.hold?.check();
  where.signal?.throwIfAborted();
  await writeBuildState(target.provider, target.channel, {
    sha: build.gitSha,
    states,
    logger: deps.logger,
    signal: where.signal,
  });
  await stampLinkDelivery(deps, target);
}

/** Record the post on a link; a failed stamp is logged, never retried (the status is already out). */
async function stampLinkDelivery(deps: BuildStateDeps, target: StateTarget): Promise<void> {
  if (target.link === undefined) {
    return;
  }
  try {
    await new GitRepositoryLinkModel(deps.db).markDelivered(target.link.id);
  } catch (error) {
    deps.logger.warn({ err: error, linkId: target.link.id }, "could not record the link delivery");
  }
}

/** What reading a project's git channels (and, with connections, its approved links) needs. */
export type ChannelDeps = Pick<BuildStateDeps, "db" | "notifiers" | "secret" | "gitConnections"> & {
  logger?: BuildStateDeps["logger"] | undefined;
};

/**
 * For a `skipped` build, the build it repeats as it is now, with whether its Storybook is available
 * (ADR 0044, decision 5); null for any other build, and for a skipped one whose source is gone.
 */
async function skipSourceOf(
  deps: BuildStateDeps,
  build: Build,
  testing: boolean,
): Promise<BuildStateSource | null> {
  const source =
    build.status === "skipped" ? await new BuildModel(deps.db).skipSourceOf(build) : null;
  if (source === null) return null;
  const publishing = await publishingOfBuild({ db: deps.db, storage: deps.storage }, source);
  const snapshots = (await snapshotsOf(deps, source, testing)) ?? [];
  return {
    id: source.id,
    gitSha: source.gitSha,
    status: source.status,
    available: publishing === "success",
    environmentMismatches: snapshots.filter((row) => isMismatchRow(row, source)).length,
  };
}

/**
 * Every git target of the project: its enabled channels and its approved repository links (those
 * that can be reached now; a link that cannot is logged and left out).
 */
export async function stateTargets(deps: ChannelDeps, projectId: string): Promise<StateTarget[]> {
  const [channels, links] = await Promise.all([
    channelTargets(deps, projectId),
    linkTargets(deps, projectId),
  ]);
  return [...channels, ...links];
}

/** The project's enabled channels with a wired `state` provider; unreadable secrets are logged and skipped. */
export async function channelTargets(deps: ChannelDeps, projectId: string): Promise<StateTarget[]> {
  const model = channelModel(deps);
  const rows = await model.list(projectId);
  return rows.flatMap((row) => {
    const view = row.enabled ? model.toView(row) : null;
    if (row.enabled && view === null) {
      deps.logger?.warn(
        { channelId: row.id, provider: row.provider },
        "failed to decrypt channel secret",
      );
    }
    return view === null ? [] : targetOf(deps, view);
  });
}

/** One channel by id, or why it cannot take part. */
async function loadTarget(
  deps: BuildStateDeps,
  channelId: string,
  projectId: string,
): Promise<StateTarget | Extract<SkipReason, "no-channel" | "disabled" | "no-provider">> {
  const model = channelModel(deps);
  const row = await model.get(channelId);
  if (row === null || row.projectId !== projectId) {
    return "no-channel";
  }
  if (!row.enabled) {
    return "disabled";
  }
  const view = model.toView(row);
  if (view === null) {
    throw new Error("channel secret cannot be decrypted with the configured keys");
  }
  return targetOf(deps, view)[0] ?? "no-provider";
}

function targetOf(
  deps: Pick<ChannelDeps, "notifiers">,
  channel: StateTarget["channel"],
): StateTarget[] {
  const provider = deps.notifiers.find((candidate) => candidate.metadata.kind === channel.provider);
  return provider !== undefined && isStateProvider(provider) ? [{ channel, provider }] : [];
}

function channelModel(deps: Pick<ChannelDeps, "db" | "secret">): NotificationChannelModel {
  return new NotificationChannelModel(
    deps.db,
    { notificationChannels: deps.db.tables.notificationChannels },
    deps.secret,
  );
}

/** Approval progress for `<prefix>/review`; only read when that status is the gate. */
async function approvalsOf(
  deps: BuildStateDeps,
  build: Build,
  project: Project,
): Promise<{ given: number; required: number } | undefined> {
  const flags = deps.flags(project);
  if (flags.testing || !flags.review) {
    return undefined;
  }
  const reviews = latestVerdicts(await new BuildReviewModel(deps.db).listByBuild(build.id));
  return {
    given: reviews.filter((review) => review.verdict === "approved").length,
    required: Math.max(1, project.reviewApprovals ?? 1),
  };
}

/** The build's snapshots (with testing on): annotations, rows and the approved count read them. */
async function snapshotsOf(
  deps: BuildStateDeps,
  build: Build,
  testing: boolean,
): Promise<Snapshot[] | undefined> {
  const wanted = testing && build.snapshotCount > 0;
  return wanted ? await new SnapshotModel(deps.db).listByBuild(build.id) : undefined;
}

/** The newer build that cancelled this one (ADR 0045), or undefined for any other build. */
async function supersededByOf(
  deps: BuildStateDeps,
  build: Build,
): Promise<{ id: string; sha: string } | undefined> {
  if (build.status !== "cancelled" || !build.supersededByBuildId) {
    return undefined;
  }
  const newer = await new BuildModel(deps.db).get(build.supersededByBuildId);
  return newer ? { id: newer.id, sha: newer.gitSha } : undefined;
}
