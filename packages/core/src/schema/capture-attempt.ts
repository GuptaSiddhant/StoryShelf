import type { InferRow } from "../db/define-table.ts";
import type { captureAttempts, captureLogs } from "../db/tables/capture.ts";

/** A capture attempt row: one queued run of a build's capture pipeline. */
export interface CaptureAttempt extends InferRow<typeof captureAttempts> {}

/** Log levels stored per capture attempt. */
export type CaptureLogLevel = "debug" | "info" | "warn" | "error";

/** A single log line captured for a build attempt. */
export interface CaptureLog extends InferRow<typeof captureLogs> {}
