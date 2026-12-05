/**
 * The delivery log (#1527) as a neutral table: one row per send attempt to a project webhook or git
 * link. No body, header, token or URL beyond its origin is ever stored. Deleted with its project.
 */
import { id, int, key, text, timestamp } from "../columns.ts";
import { defineTable, index } from "../define-table.ts";

export const deliveryLog = defineTable(
  "delivery_log",
  {
    id: id("id").primaryKey(),
    projectId: id("project_id").notNull().references("projects", "id", "cascade"),
    targetKind: key("target_kind", 32).notNull(),
    targetId: id("target_id").notNull(),
    event: key("event", 128).notNull(),
    outcome: key("outcome", 32).notNull(),
    httpStatus: int("http_status"),
    error: text("error"),
    createdAt: timestamp("created_at").notNull(),
  },
  {
    indexes: [
      index("delivery_log_target_idx", ["projectId", "targetKind", "targetId", "createdAt"]),
      index("delivery_log_created_idx", ["createdAt"]),
    ],
  },
);
