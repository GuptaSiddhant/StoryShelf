import type { InferRow } from "../db/define-table.ts";
import type { labelTypes, buildLabels } from "../db/tables/label.ts";
/** A label-type row. */
export interface LabelType extends InferRow<typeof labelTypes> {}

/** A build-label row. */
export interface BuildLabel extends InferRow<typeof buildLabels> {}
