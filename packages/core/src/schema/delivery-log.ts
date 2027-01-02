import type { InferRow } from "../db/define-table.ts";
import type { deliveryLog } from "../db/tables/delivery-log.ts";
/**
 * What a delivery log row (#1527) may name: a project webhook, or a git link (ADR 0054). Both are
 * outbound sends whose outcome a project admin wants to see.
 */
export type DeliveryTargetKind = "webhook" | "git-link";

/** How one send ended. A retry that is still owed is not a row: only attempts that ended are logged. */
export type DeliveryOutcome = "delivered" | "failed";

/**
 * One send attempt to a webhook or git link. A row never holds a body, a header, a token or a URL
 * beyond its origin; `error` has been through `redactSecrets`. Deleted with its project, and pruned
 * after a fixed window by the retention sweep.
 */
export interface DeliveryLogRow extends InferRow<typeof deliveryLog> {}
