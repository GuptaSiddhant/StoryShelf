import { index, int, mysqlTable, text, varchar } from "drizzle-orm/mysql-core";
import { datetime } from "./datetime.ts";
import { projects } from "./project.ts";

/** One send attempt to a webhook or git link (#1527). Never a body, header, token or full URL. */
export const deliveryLog = mysqlTable(
  "delivery_log",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    projectId: varchar("project_id", { length: 64 })
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    targetKind: varchar("target_kind", { length: 32 }).notNull(),
    targetId: varchar("target_id", { length: 64 }).notNull(),
    event: varchar("event", { length: 128 }).notNull(),
    outcome: varchar("outcome", { length: 32 }).notNull(),
    httpStatus: int("http_status"),
    error: text("error"),
    createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull(),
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
