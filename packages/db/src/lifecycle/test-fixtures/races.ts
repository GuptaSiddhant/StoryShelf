/** Races every SQL dialect must end the same way, for the suites that have a real server. */
import type {
  BuildReferenceLifecycle,
  BuildReferenceOwner,
} from "@storyshelf/core/adapter/database";
import { expect } from "vitest";

/** Seed a project with two available builds and name an owner in it. */
export type SeedBuilds = () => Promise<{
  owner: BuildReferenceOwner;
  buildIds: readonly [string, string];
}>;

/**
 * Two cleaners ask for each step of one build at the same moment, over and over: exactly one takes it.
 * The one that waited for the build's lock must see the step the other committed meanwhile.
 */
export async function takesEachStepOnce(
  seed: SeedBuilds,
  cleaners: readonly [BuildReferenceLifecycle, BuildReferenceLifecycle],
): Promise<void> {
  const rounds = 20;
  const once = ["already-done", "done"];
  const both = async (
    step: (cleaner: BuildReferenceLifecycle) => Promise<string>,
  ): Promise<string[]> =>
    (await Promise.all(cleaners.map(async (cleaner) => await step(cleaner)))).toSorted();
  for (let round = 0; round < rounds; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one race at a time
    const { owner, buildIds } = await seed();
    const [buildId] = buildIds;
    // oxlint-disable-next-line no-await-in-loop -- one race at a time
    expect(await cleaners[0].claimDeletion(owner.projectId, buildId)).toBe("claimed");
    expect(
      // oxlint-disable-next-line no-await-in-loop -- one race at a time
      await both(async (one) => await one.releaseBuildContent(owner.projectId, buildId, ["hash"])),
    ).toEqual(once);
    expect(
      // oxlint-disable-next-line no-await-in-loop -- one race at a time
      await both(async (one) => await one.markStorageDeleted(owner.projectId, buildId)),
    ).toEqual(once);
  }
}

/**
 * A deletion claim that waited for an admission sees the reference it committed. Run it on sessions
 * whose `default_transaction_isolation` is stricter than READ COMMITTED: the lifecycle must not
 * inherit it, or the claim reads from before its wait and tombstones a pinned build.
 */
export async function claimSeesTheAdmissionItWaitedFor(
  seed: SeedBuilds,
  [writer, claimer]: readonly [BuildReferenceLifecycle, BuildReferenceLifecycle],
  untilWaiting: () => Promise<void>,
): Promise<void> {
  const { owner, buildIds } = await seed();
  const [buildId] = buildIds;
  let claim: Promise<string> | undefined;
  await writer.replaceFencedReferences(owner, 0, [buildId], async () => {
    claim = claimer.claimDeletion(owner.projectId, buildId);
    await untilWaiting();
  });
  expect(await claim).toBe("protected");
}
