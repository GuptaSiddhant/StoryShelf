import type { InferRow } from "../db/define-table.ts";
import type { tokens } from "../db/tables/access.ts";
/** A CI token row (hash only; the secret itself is never stored). */
export interface Token extends InferRow<typeof tokens> {}
