import type { InferRow } from "../db/define-table.ts";
import type { buildComponents } from "../db/tables/build-content.ts";
/**
 * Row type of `build_components` (ADR 0006, decision 9): one row per component of a published
 * build, written from the build's Storybook index when publishing ends. A component is the
 * stories and docs entries that share a story file (`importPath`).
 */

/** One component of one build, as persisted from the Storybook index. */
export interface BuildComponent extends InferRow<typeof buildComponents> {}
