import type { InferRow } from "../db/define-table.ts";
import type { pushSubscriptions } from "../db/tables/push.ts";
/**
 * One browser or device a person registered for web push (ADR 0048, decision 4). `endpoint` is the
 * push service URL and is unique; `p256dh` and `auth` are that device's keys. None of the three is
 * ever logged. The row is deleted with its user.
 */
export interface PushSubscriptionRow extends InferRow<typeof pushSubscriptions> {}
