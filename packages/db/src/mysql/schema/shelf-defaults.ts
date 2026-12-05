import { mysqlTable, text } from "drizzle-orm/mysql-core";
import { datetime } from "./datetime.ts";

/** Narrow `shelf_defaults` table definition: the one row of shelf-wide project defaults. */
export const shelfDefaults = mysqlTable("shelf_defaults", {
  id: text("id").primaryKey(),
  settings: text("settings").notNull(),
  updatedAt: datetime("updated_at", { mode: "string", fsp: 3 }).notNull(),
  updatedBy: text("updated_by"),
});
