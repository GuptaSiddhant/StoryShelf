/**
 * Wire protocol between the app's forked capture handler (parent) and `runCaptureChild` (child).
 * Plain JSON only. The parent owns the queue: it pushes each leased job to the child, and the
 * child only reports on it (ADR 0006, decision 5), so there is no `poll`, `enqueue`, `ack` or `nack`.
 */
import type { ShardRepeatedEvent } from "../../jobs/consumer/metrics.ts";
import type { ConsumerJob } from "../../jobs/consumer/types.ts";
import type { OutboundPolicy } from "../../utils/outbound.ts";

/** Parent to child. `runId` names one push of a job; a re-push after a crash gets a new one. */
export type ParentMessage =
  /** Run this leased job. The child holds the same database, storage and runner configuration. */
  | { type: "run"; runId: string; job: ConsumerJob }
  /** The lease is lost or the job was cancelled: stop the render (`runner.cancel`). */
  | { type: "cancel"; runId: string }
  /**
   * The operator's outbound policy (`config.outbound`), sent once, before the first `run`, so the
   * child's outbound guard (its capture browser's egress proxy included) matches the parent's.
   */
  | { type: "outbound"; policy: OutboundPolicy };

/** Child to parent. */
export type ChildMessage =
  /** The run made progress; the parent renews the job's lease. */
  | { type: "progress"; runId: string }
  /** The run finished; the parent acknowledges the job. */
  | { type: "done"; runId: string }
  /** The run threw; the parent retries or fails the job by its attempt count. */
  | { type: "failed"; runId: string; error: string }
  /**
   * A shard run re-captured work an earlier delivery had stored. Counts only, no payload, and no
   * `runId`: the parent records it on its own counter whichever run raised it. A parent that does
   * not know this message drops it like any unknown one, so adding it needs no version bump.
   */
  | ({ type: "shard-repeated" } & ShardRepeatedEvent);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isJob(value: unknown): value is ConsumerJob {
  return isRecord(value) && typeof value["buildId"] === "string" && value["buildId"].length > 0;
}

function isOptionalCount(value: unknown): boolean {
  return (
    value === undefined || (typeof value === "number" && Number.isInteger(value) && value >= 0)
  );
}

function isShardRepeated(value: Record<string, unknown>): boolean {
  const repeated = value["repeated"];
  return (
    typeof repeated === "number" &&
    Number.isInteger(repeated) &&
    repeated >= 0 &&
    isOptionalCount(value["attempt"]) &&
    isOptionalCount(value["limit"])
  );
}

/** Runtime guard for a message arriving from the child (never trust an IPC payload's shape). */
export function isChildMessage(value: unknown): value is ChildMessage {
  if (isRecord(value) && value["type"] === "shard-repeated") {
    return isShardRepeated(value);
  }
  if (!isRecord(value) || typeof value["runId"] !== "string") {
    return false;
  }
  const type = value["type"];
  return (
    type === "progress" ||
    type === "done" ||
    (type === "failed" && typeof value["error"] === "string")
  );
}

function isOutboundPolicy(value: unknown): value is OutboundPolicy {
  if (!isRecord(value)) {
    return false;
  }
  const hosts = value["allowHosts"];
  const http = value["allowHttp"];
  return (
    (hosts === undefined || (Array.isArray(hosts) && hosts.every((h) => typeof h === "string"))) &&
    (http === undefined || typeof http === "boolean")
  );
}

/** Runtime guard for a message arriving from the parent. */
export function isParentMessage(value: unknown): value is ParentMessage {
  if (isRecord(value) && value["type"] === "outbound") {
    return isOutboundPolicy(value["policy"]);
  }
  if (!isRecord(value) || typeof value["runId"] !== "string") {
    return false;
  }
  return value["type"] === "cancel" || (value["type"] === "run" && isJob(value["job"]));
}
