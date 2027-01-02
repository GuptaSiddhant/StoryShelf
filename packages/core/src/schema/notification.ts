import type { InferRow } from "../db/define-table.ts";
import type { notificationChannels, notificationSubscriptions } from "../db/tables/notification.ts";
/** A project (or site-wide) notification channel row. */
export interface NotificationChannelRow extends InferRow<typeof notificationChannels> {}

/** A per-user opt-in row for project notifications. */
export interface NotificationSubscriptionRow extends InferRow<typeof notificationSubscriptions> {}
