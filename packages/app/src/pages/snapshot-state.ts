import { worstStatus } from "@storyshelf/core/models";
import type { ListedSnapshot } from "../listed-snapshot.ts";
import { statusLabel, statusTone } from "../ui/components.tsx";
import { MIGRATED_LABEL, isMigrated } from "./environment-change.ts";

/** How a snapshot's result is named and coloured. */
export interface SnapshotState {
  label: string;
  tone: ReturnType<typeof statusTone>;
}

/**
 * A snapshot's result for a badge. An environment migration is stored as `unchanged` but is not
 * evidence of unchanged pixels (ADR 0038), so it is named as what it is.
 */
export function snapshotState(
  snapshot: Pick<ListedSnapshot, "status" | "envChange">,
  build?: { isDefault: boolean },
): SnapshotState {
  return stateOf(snapshot.status, isMigrated(snapshot, build));
}

/** The most attention-worthy result of several snapshots of one build. */
export function rollupState(
  snapshots: readonly Pick<ListedSnapshot, "status" | "envChange">[],
  build?: { isDefault: boolean },
): SnapshotState {
  return stateOf(
    worstStatus(snapshots.map((snapshot) => snapshot.status)),
    snapshots.some((snapshot) => isMigrated(snapshot, build)),
  );
}

/** Name a status; a migration only takes the place of `unchanged`, never of a verdict. */
export function stateOf(status: ListedSnapshot["status"], migrated: boolean): SnapshotState {
  return migrated && status === "unchanged"
    ? { label: MIGRATED_LABEL, tone: "info" }
    : { label: statusLabel(status), tone: statusTone(status) };
}
