/**
 * Row type of `shelf_defaults`: the one row of shelf-wide defaults for new projects (ADR 0055,
 * decision 2). `settings` is JSON text, validated in code by `ShelfDefaultsSchema`.
 */

/** The single shelf-defaults row. */
export interface ShelfDefaultsRow {
  /** Always {@link SHELF_DEFAULTS_ID}: the table holds one row. */
  id: string;
  /** The defaults, as JSON text. */
  settings: string;
  updatedAt: string;
  /** User that last wrote it, when a person did. */
  updatedBy: string | null;
}

/** Primary key of the one `shelf_defaults` row. */
export const SHELF_DEFAULTS_ID = "default";
