import type { InferRow } from "../db/define-table.ts";
import type { userConnections } from "../db/tables/access.ts";
/**
 * A user's own OAuth connection to an external service (`design` providers today,
 * issue trackers later). One per user and service; tokens are encrypted at rest.
 */
export interface UserConnection extends InferRow<typeof userConnections> {}
