import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { projects } from "./project.ts";

/** One send attempt to a webhook or git link (#1527). Never a body, header, token or full URL. */
export const deliveryLog = sqliteTable(
  "delivery_log",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    targetKind: text("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    event: text("event").notNull(),
    outcome: text("outcome").notNull(),
    httpStatus: integer("http_status"),
    error: text("error"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("delivery_log_target_idx").on(
      table.projectId,
      table.targetKind,
      table.targetId,
      table.createdAt,
    ),
    index("delivery_log_created_idx").on(table.createdAt),
  ],
);
