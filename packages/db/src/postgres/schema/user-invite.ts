import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { users } from "./user.ts";

/** Invite token for local accounts (one-time, hashed at rest). */
export const userInviteTokens = pgTable(
  "user_invite_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "string" }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true, mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull(),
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
