/** Baseline preparation (ADR 0039, "activation") on Postgres: the shared run over its locks. */
import { prepareBaselines, type PreparationResult } from "../lifecycle/baseline-preparation.ts";
import { postgresLifecycle } from "./lifecycle-dialect.ts";

/** Prepare the baseline pins in one transaction; see {@link prepareBaselines} for `beforeCommit`. */
export async function prepareBaselineReferences(
  database: unknown,
  beforeCommit?: () => Promise<void>,
): Promise<PreparationResult> {
  return await prepareBaselines(postgresLifecycle(database), beforeCommit);
}
