import { pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** Narrow `shelf_defaults` table definition: the one row of shelf-wide project defaults. */
export const shelfDefaults = pgTable("shelf_defaults", {
  id: text("id").primaryKey(),
  settings: text("settings").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull(),
  updatedBy: text("updated_by"),
});
