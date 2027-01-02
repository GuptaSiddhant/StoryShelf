/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
/** The environment mismatch policy of a project changed: show it on the checks already posted (ADR 0038). */
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { BuildModel } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import { requestBuildState } from "../git-status.ts";
import { getStore } from "../store.ts";

/** Newest builds of the project looked at. */
const RECENT_BUILDS = 200;

/**
 * When a save changed `strictEnvironment`, ask for the state of the newest build of each feature
 * branch again. The policy is read when a check is written, so without this a pull request would
 * stay blocked after the policy was turned off (or green after it was turned on) until its next
 * push. Older builds of a branch keep what they show. The setting is saved already, so a failed
 * lookup is logged, not thrown. Returns the number of builds asked.
 */
export async function refreshEnvironmentPolicy(before: Project, after: Project): Promise<number> {
  if ((before.strictEnvironment === true) === (after.strictEnvironment === true)) {
    return 0;
  }
  const { db, logger } = getStore();
  try {
    const asked = await requestNewestStates(db, after.id);
    logger.info(
      { projectId: after.id, strict: after.strictEnvironment === true, asked },
      "environment mismatch policy changed",
    );
    return asked;
  } catch (err) {
    logger.warn(
      { err, projectId: after.id },
      "could not refresh checks for the environment policy",
    );
    return 0;
  }
}

/** Ask for the state of the newest build of each feature branch; resolves to how many were asked. */
async function requestNewestStates(db: DatabaseAdapter, projectId: string): Promise<number> {
  const recent = await new BuildModel(db).list(projectId, { limit: RECENT_BUILDS });
  const builds = newestPerBranch(recent.filter((build) => !build.isDefault));
  await Promise.all(
    builds.map(async (build) => {
      await requestBuildState(build.id);
    }),
  );
  return builds.length;
}

/** `builds` is newest first, so the first one of a branch is its newest. */
function newestPerBranch(builds: readonly Build[]): Build[] {
  const newest = new Map<string, Build>();
  for (const build of builds) {
    if (!newest.has(build.gitBranch)) {
      newest.set(build.gitBranch, build);
    }
  }
  return [...newest.values()];
}
