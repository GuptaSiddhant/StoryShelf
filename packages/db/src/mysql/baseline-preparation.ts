/** Baseline preparation (ADR 0039, "activation") on MySQL: the shared run over its locks. */
import { prepareBaselines, type PreparationResult } from "../lifecycle/baseline-preparation.ts";
import { mysqlLifecycle } from "./lifecycle-dialect.ts";
import type { LifecyclePool } from "./lifecycle-transaction.ts";

/** Prepare the baseline pins in one transaction; see {@link prepareBaselines} for `beforeCommit`. */
export async function prepareBaselineReferences(
  pool: LifecyclePool,
  beforeCommit?: () => Promise<void>,
): Promise<PreparationResult> {
  return await prepareBaselines(mysqlLifecycle(pool), beforeCommit);
}
