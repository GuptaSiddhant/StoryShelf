import type { InferRow } from "../db/define-table.ts";
import type { shelfDefaults } from "../db/tables/settings.ts";
/**
 * Row type of `shelf_defaults`: the one row of shelf-wide defaults for new projects (ADR 0055,
 * decision 2). `settings` is JSON text, validated in code by `ShelfDefaultsSchema`.
 */

/** The single shelf-defaults row. */
export interface ShelfDefaultsRow extends InferRow<typeof shelfDefaults> {}

/** Primary key of the one `shelf_defaults` row. */
export const SHELF_DEFAULTS_ID = "default";
