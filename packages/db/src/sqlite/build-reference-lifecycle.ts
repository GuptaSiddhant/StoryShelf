/** The build retention lifecycle (ADR 0039) on SQLite: the shared operations over its write lock. */
import type {
  BuildReferenceLifecycle,
  BuildReferenceOwner,
  TxStore,
} from "@storyshelf/core/adapter/database";
import { lifecycleOver } from "../lifecycle/build-reference-lifecycle.ts";
import { sqliteLifecycle } from "./lifecycle-dialect.ts";

export { prepareBaselineReferences } from "./baseline-preparation.ts";

/**
 * The lifecycle over a SQLite file (never `:memory:`, which no second connection can share); each
 * operation opens its own connection. `onContention` lets a test see that an operation is waiting.
 */
export function createBuildReferenceLifecycle(
  path: string,
  onContention?: () => void,
): BuildReferenceLifecycle {
  return lifecycleOver(sqliteLifecycle(path, onContention));
}

/** One fenced replacement on the file at `path`, for a caller that holds no lifecycle. */
export async function replaceFencedReferences<T>(
  path: string,
  owner: BuildReferenceOwner,
  generation: number,
  buildIds: readonly string[],
  writeDomain: (tx: TxStore) => Promise<T>,
): Promise<{ result: T; generation: number }> {
  const lifecycle = createBuildReferenceLifecycle(path);
  return await lifecycle.replaceFencedReferences(owner, generation, buildIds, writeDomain);
}
