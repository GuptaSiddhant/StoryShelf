import type { Snapshot } from "@storyshelf/core/schema";

/** The JSON columns a list may leave unread: the review lists and the library skip some of them. */
type UnreadColumns = "a11yViolations" | "comparisonMetadata" | "mode";

/**
 * A snapshot in a list read without some JSON columns. A full row is one too; a caller that renders
 * a row in detail reads it again in full.
 */
export type ListedSnapshot = Omit<Snapshot, UnreadColumns> & Partial<Pick<Snapshot, UnreadColumns>>;
