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
export interface DeliveryLogRow {
  id: string;
  projectId: string;
  /** A {@link DeliveryTargetKind}; text in every dialect. */
  targetKind: string;
  /** The webhook id, or the git link id. */
  targetId: string;
  /** Event name of the send (`build:approved`, or the status posted for a git link). */
  event: string;
  /** A {@link DeliveryOutcome}; text in every dialect. */
  outcome: string;
  /** The receiver's HTTP status when the attempt got an answer, else null. */
  httpStatus: number | null;
  /** Redacted error text, null on a delivered send. */
  error: string | null;
  createdAt: string;
}
