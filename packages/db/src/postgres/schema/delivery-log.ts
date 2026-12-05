import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { projects } from "./project.ts";

/** One send attempt to a webhook or git link (#1527). Never a body, header, token or full URL. */
export const deliveryLog = pgTable(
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
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull(),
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
