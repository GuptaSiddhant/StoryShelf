import type { InferRow } from "../db/define-table.ts";
import type { webhooks } from "../db/tables/notification.ts";
/** A webhook subscription row. */
export interface Webhook extends InferRow<typeof webhooks> {}
