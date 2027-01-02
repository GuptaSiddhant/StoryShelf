import type { InferRow } from "../db/define-table.ts";
import type { baselines } from "../db/tables/snapshot.ts";
/** A baseline row. */
export interface Baseline extends InferRow<typeof baselines> {}
