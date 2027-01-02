import { index, mysqlTable, text } from "drizzle-orm/mysql-core";
import { datetime } from "./datetime.ts";
import { users } from "./user.ts";

/** Invite token for local accounts (one-time, hashed at rest). */
export const userInviteTokens = mysqlTable(
  "user_invite_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: datetime("expires_at", { mode: "string", fsp: 3 }).notNull(),
    usedAt: datetime("used_at", { mode: "string", fsp: 3 }),
    createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull(),
  },
  (t) => [index("user_invite_tokens_user_id_idx").on(t.userId)],
);

/** A user invite token row. */
export interface UserInviteToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}
