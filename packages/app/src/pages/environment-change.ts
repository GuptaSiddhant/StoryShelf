import type { EnvironmentChange } from "@storyshelf/core/capture";
/** Reads the capture-environment migrations recorded on a build's snapshots. */
import type { ListedSnapshot } from "../listed-snapshot.ts";

/** What changed, in words a reviewer recognises. */
const FIELD_LABELS: Record<string, string> = {
  engine: "browser engine",
  browserVersion: "browser version",
  platform: "host platform",
  deviceScaleFactor: "device scale factor",
  fontsHash: "installed fonts",
  viewport: "viewport size",
  sizing: "screenshot sizing",
  unknown: "capture environment",
};

/** A snapshot's recorded change; null when it has none or the stored value is unreadable. */
export function environmentChangeOf(
  snapshot: Pick<ListedSnapshot, "envChange">,
): EnvironmentChange | null {
  if (!snapshot.envChange) {
    return null;
  }
  try {
    const value = JSON.parse(snapshot.envChange) as Partial<EnvironmentChange>;
    return Array.isArray(value.changed) && value.to ? (value as EnvironmentChange) : null;
  } catch {
    return null;
  }
}

/**
 * Whether the snapshot is an environment migration: its default-branch baseline moved because the
 * capture environment is known to have changed. Rows written before the capture recorded that
 * itself are recognised when `build` is given and counts as a default-branch build.
 */
export function isMigrated(
  snapshot: Pick<ListedSnapshot, "envChange">,
  build?: { isDefault: boolean },
): boolean {
  const change = environmentChangeOf(snapshot);
  return (
    change !== null &&
    (change.migration !== undefined || (build?.isDefault === true && change.changed.length > 0))
  );
}

/** Whether the migration's old and new images were compared; the diff fields mean nothing otherwise. */
export function migrationCompared(snapshot: Pick<ListedSnapshot, "envChange">): boolean {
  return environmentChangeOf(snapshot)?.migration?.compared === true;
}

/** How a migrated snapshot is named: never "unchanged", which would claim equal pixels. */
export const MIGRATED_LABEL = "Environment migrated";

/** The changed components with their old and new values, where a value reads as one. */
export function describeChange(change: EnvironmentChange): string {
  return change.changed.map((field) => `${labelOf(field)}${valuesOf(change, field)}`).join(", ");
}

const READABLE = ["engine", "browserVersion", "platform", "deviceScaleFactor"] as const;

function valuesOf(change: EnvironmentChange, field: string): string {
  const key = READABLE.find((name) => name === field);
  const [from, to] = key ? [change.from?.[key], change.to[key]] : [];
  return from === undefined || from === null || to === undefined || to === null
    ? ""
    : ` (${from} → ${to})`;
}

/** What a build's migrated snapshots looked like next to their previous images. */
export interface MigrationOutcome<Row> {
  count: number;
  /** Differ by more than the project tolerates, largest difference first. */
  different: Row[];
  /** Compared and within the tolerance. */
  within: number;
  /** No comparison exists. */
  notCompared: number;
}

/** Sort a build's migrated snapshots by what their comparison showed. */
export function migrationOutcome<
  Row extends Pick<ListedSnapshot, "envChange" | "diffPassed" | "diffRatio">,
>(snapshots: readonly Row[], build: { isDefault: boolean }): MigrationOutcome<Row> {
  const migrated = snapshots.filter((snapshot) => isMigrated(snapshot, build));
  const compared = migrated.filter((snapshot) => migrationCompared(snapshot));
  const different = compared.filter((snapshot) => snapshot.diffPassed === false);
  return {
    count: migrated.length,
    different: different.toSorted((a, b) => (b.diffRatio ?? 0) - (a.diffRatio ?? 0)),
    within: compared.length - different.length,
    notCompared: migrated.length - compared.length,
  };
}

/** Summary across a build's snapshots. */
export interface EnvironmentChangeSummary {
  /** Snapshots whose environment differs from their baseline's. */
  count: number;
  /** Distinct labels of what changed, in first-seen order. */
  fields: string[];
  /** `from -> to` for the browser version when every migrated snapshot agrees on it. */
  browserVersion?: { from: string; to: string };
}

/** Summarise the build's environment migrations, or null when there were none. */
export function summariseEnvironmentChanges(
  snapshots: readonly Pick<ListedSnapshot, "envChange">[],
): EnvironmentChangeSummary | null {
  const changes = snapshots
    .map((snapshot) => environmentChangeOf(snapshot))
    .filter((change): change is EnvironmentChange => change !== null && change.changed.length > 0);
  if (changes.length === 0) {
    return null;
  }
  const fields = [...new Set(changes.flatMap((change) => change.changed))].map((field) =>
    labelOf(field),
  );
  return { count: changes.length, fields, ...browserVersionOf(changes) };
}

/** Snapshots compared with a baseline measured another way, and the components that could not be compared. */
export interface PartlyUnknownSummary {
  count: number;
  fields: string[];
}

/**
 * Summarise the snapshots whose baseline was measured under another measurement version, so some
 * components were compared as unknown (never as a change); null when there were none.
 */
export function summarisePartlyUnknown(
  snapshots: readonly Pick<ListedSnapshot, "envChange">[],
): PartlyUnknownSummary | null {
  const unknown = snapshots
    .map((snapshot) => environmentChangeOf(snapshot)?.unknown ?? [])
    .filter((fields) => fields.length > 0);
  if (unknown.length === 0) {
    return null;
  }
  const fields = [...new Set(unknown.flat())].map((field) => labelOf(field));
  return { count: unknown.length, fields };
}

/** Human label for a changed component. */
export function labelOf(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

function browserVersionOf(
  changes: EnvironmentChange[],
): Pick<EnvironmentChangeSummary, "browserVersion"> {
  const pairs = new Set(
    changes.map(
      (change) => `${change.from?.browserVersion ?? ""}\u0000${change.to.browserVersion ?? ""}`,
    ),
  );
  if (pairs.size !== 1) {
    return {};
  }
  const [from, to] = [...pairs][0]?.split("\u0000") ?? [];
  return from && to && from !== to ? { browserVersion: { from, to } } : {};
}
