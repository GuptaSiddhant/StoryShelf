/**
 * The web push devices (ADR 0048) as a neutral table: the push service URL (unique) and the
 * device's own keys. None of the three is ever logged. Deleted with its user.
 */
import { id, int, key, text, timestamp } from "../columns.ts";
import { defineTable } from "../define-table.ts";

export const pushSubscriptions = defineTable("push_subscriptions", {
  id: id("id").primaryKey(),
  userId: id("user_id").notNull().references("users", "id", "cascade"),
  /** Push service URL for this device (unique). */
  endpoint: key("endpoint", 512).notNull().unique(),
  /** The device's public key (base64url). */
  p256dh: text("p256dh").notNull(),
  /** The device's auth secret (base64url). */
  auth: text("auth").notNull(),
  /** A name the person gave the device, or null. */
  label: text("label"),
  createdAt: timestamp("created_at").notNull(),
  /** ISO-8601 time of the last accepted send, null before the first. */
  lastSuccessAt: timestamp("last_success_at"),
  /** Failed sends since the last success. */
  failureCount: int("failure_count").notNull().default(0),
});
