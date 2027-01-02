/** Webhooks and notification channels and subscriptions, as neutral tables. */
import { bool, id, text, timestamp } from "../columns.ts";
import { defineTable, index, uniqueIndex } from "../define-table.ts";

export const webhooks = defineTable("webhooks", {
  id: id("id").primaryKey(),
  projectId: id("project_id").notNull().references("projects", "id", "cascade"),
  url: text("url").notNull(),
  secretEncrypted: text("secret_encrypted").notNull(),
  events: text("events"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

/** A chat or email channel; a null `project_id` is a site-wide channel. */
export const notificationChannels = defineTable(
  "notification_channels",
  {
    id: id("id").primaryKey(),
    /** Owning project, or null for site-wide admin (`sys:*`) channels. */
    projectId: id("project_id").references("projects", "id", "cascade"),
    /** Provider kind (e.g. "slack-webhook", "teams-workflow", "email"). */
    provider: text("provider").notNull(),
    /** JSON-serialized provider config (toggles, addresses; never secrets). */
    config: text("config").notNull(),
    /** AES-256-GCM secret (webhook URL / SMTP pass), null when none. */
    secretEncrypted: text("secret_encrypted"),
    /** JSON array of subscribed events, or null for all. */
    events: text("events"),
    enabled: bool("enabled").notNull().default(true),
    /** Last delivery error (sanitized), null while the channel delivers cleanly. */
    lastError: text("last_error"),
    /** ISO-8601 time of {@link lastError}. */
    lastErrorAt: timestamp("last_error_at"),
    lastDeliveredAt: timestamp("last_delivered_at"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  { indexes: [index("notification_channels_project_id_idx", ["projectId"])] },
);

export const notificationSubscriptions = defineTable(
  "notification_subscriptions",
  {
    id: id("id").primaryKey(),
    projectId: id("project_id").notNull().references("projects", "id", "cascade"),
    userId: id("user_id").notNull().references("users", "id", "cascade"),
    /** JSON array of subscribed events, or null for all. */
    events: text("events"),
    /** JSON array of channels (e.g. ["email"]); v1 supports email only. */
    via: text("via"),
    enabled: bool("enabled").notNull().default(true),
    /**
     * Whether this person takes `review:requested` (default true). False opts them out of that one
     * default-on topic and leaves their other topics and channels as they are (#450).
     */
    reviewRequests: bool("review_requests").notNull().default(true),
    createdAt: timestamp("created_at").notNull(),
  },
  {
    indexes: [uniqueIndex("notification_subscriptions_project_user_idx", ["projectId", "userId"])],
  },
);
