import { sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Narrow `shelf_defaults` table definition: the one row of shelf-wide project defaults. */
export const shelfDefaults = sqliteTable("shelf_defaults", {
  id: text("id").primaryKey(),
  settings: text("settings").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by"),
});
