import type { InferRow } from "../db/define-table.ts";
import type { snapshots } from "../db/tables/snapshot.ts";

/** A snapshot row. */
export interface Snapshot extends InferRow<typeof snapshots> {}
