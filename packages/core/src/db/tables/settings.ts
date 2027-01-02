/** `site_settings` and `schema_meta`, the app's own key-value tables, as neutral tables. */
import { id, text, timestamp } from "../columns.ts";
import { defineTable } from "../define-table.ts";

/** Key-value facts the app learns at runtime (ADR 0007, decision 6). */
export const siteSettings = defineTable("site_settings", {
  /** Setting key (`public_origin`). */
  id: id("id").primaryKey(),
  /** Value, as text (JSON for structured settings). */
  value: text("value").notNull(),
  /** User that last wrote it, when a person did. */
  updatedBy: text("updated_by"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

/** The one row of shelf-wide defaults for new projects (ADR 0055, decision 2). */
export const shelfDefaults = defineTable("shelf_defaults", {
  /** Always {@link SHELF_DEFAULTS_ID}: the table holds one row. */
  id: id("id").primaryKey(),
  /** The defaults, as JSON text. */
  settings: text("settings").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
  /** User that last wrote it, when a person did. */
  updatedBy: text("updated_by"),
});

/** The release that last migrated the database (ADR 0053, decision 2). */
export const schemaMeta = defineTable("schema_meta", {
  /** Always `schema`: the table holds one row. */
  id: id("id").primaryKey(),
  /** Release (`major.minor.patch`) that last ran the migrations. */
  version: text("version").notNull(),
  /** When that release wrote the row. */
  migratedAt: timestamp("migrated_at").notNull(),
});
