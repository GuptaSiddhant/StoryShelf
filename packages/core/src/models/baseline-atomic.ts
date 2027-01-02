/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
/** Transactional baseline mutation for adapters with explicit reference lifecycle support. */
import { and, eq } from "drizzle-orm";
import type { Table } from "drizzle-orm";
import { DEFAULT_BROWSER } from "../adapters/capture-runner.ts";
import type { BuildReferenceLifecycle, TxStore } from "../adapters/database.ts";
import type { Baseline } from "../schema/baseline.ts";
import type { Snapshot } from "../schema/snapshot.ts";
import { BaselineWriteConflict } from "./baseline-conflict.ts";
import { previousSlotOf, type PreviousSlot } from "./baseline-previous.ts";
import { col } from "./columns.ts";

export interface AtomicBaselineInput {
  id: string;
  existingId: string | null;
  existingVersion: string | null;
  projectId: string;
  storyId: string;
  viewport: string;
  branch: string;
  browser: string;
  snapshotId: string;
  sourceBuildId: string | null;
  originalPath: string;
  screenshotPath: string;
  /** The new image's environment; absent is unknown, never the replaced image's. */
  infraHash: string | null | undefined;
  fingerprint: string | null | undefined;
  mode: string | null | undefined;
  /**
   * Keep the replaced image in the row's previous slot (ADR 0038). `when` is asked inside the
   * transaction about the row really being replaced, so of two racing migrations only the first
   * keeps one; `screenshotPath` is where the replaced image's shared copy lives.
   */
  keepPrevious?: { when: (replaced: Baseline) => boolean; screenshotPath: string } | undefined;
  beforeWrite?: (tx: TxStore) => Promise<void>;
}

/** Atomically change the baseline row and its complete build-reference set. */
export async function upsertAtomicBaseline(
  lifecycle: BuildReferenceLifecycle,
  tables: { baselines: Table; snapshots: Table },
  input: AtomicBaselineInput,
): Promise<Baseline> {
  const owner = { projectId: input.projectId, type: "baseline" as const, id: input.id };
  const generation = await lifecycle.referenceGeneration(owner);
  const updated = await lifecycle.replaceFencedReferences(
    owner,
    generation,
    input.sourceBuildId ? [input.sourceBuildId] : [],
    async (tx) => {
      await input.beforeWrite?.(tx);
      return await writeBaseline(tx, tables, input);
    },
  );
  return updated.result;
}

async function writeBaseline(
  tx: TxStore,
  tables: { baselines: Table; snapshots: Table },
  input: AtomicBaselineInput,
): Promise<Baseline> {
  const rows = (await tx.list(tables.baselines, {
    where: and(
      eq(col(tables.baselines, "projectId"), input.projectId),
      eq(col(tables.baselines, "storyId"), input.storyId),
      eq(col(tables.baselines, "viewportName"), input.viewport),
      eq(col(tables.baselines, "branch"), input.branch),
      eq(col(tables.baselines, "browser"), input.browser),
    ),
    limit: 1,
  })) as unknown as Baseline[];
  const existing = rows[0] ?? null;
  assertBaselineUnchanged(existing, input);
  if (input.sourceBuildId) await assertSource(tx, tables.snapshots, input);
  const now = nextBaselineVersion(existing?.updatedAt ?? null, new Date());
  const fields = {
    snapshotId: input.snapshotId,
    sourceBuildId: input.sourceBuildId,
    screenshotPath: input.screenshotPath,
    infraHash: input.infraHash ?? null,
    fingerprint: input.fingerprint ?? null,
    mode: input.mode ?? existing?.mode ?? null,
    updatedAt: now,
    ...keptSlot(existing, input.keepPrevious, now),
  };
  return (existing
    ? await tx.update(tables.baselines, existing.id, fields)
    : await tx.insert(tables.baselines, {
        ...fields,
        id: input.id,
        projectId: input.projectId,
        storyId: input.storyId,
        viewportName: input.viewport,
        branch: input.branch,
        browser: input.browser,
        createdAt: now,
      })) as unknown as Baseline;
}

/** The previous slot to write with the new image; nothing when the slot stays as it is. */
function keptSlot(
  existing: Baseline | null,
  keep: AtomicBaselineInput["keepPrevious"],
  now: string,
): Partial<PreviousSlot> {
  return existing && keep?.when(existing) ? previousSlotOf(existing, keep.screenshotPath, now) : {};
}

function assertBaselineUnchanged(existing: Baseline | null, input: AtomicBaselineInput): void {
  if (
    (existing?.id ?? null) !== input.existingId ||
    (existing?.updatedAt ?? null) !== input.existingVersion
  )
    throw new BaselineWriteConflict("Baseline changed during promotion; retry");
}

/** Keep the version advancing even when updates share a millisecond or clocks move backwards. */
export function nextBaselineVersion(previous: string | null, now: Date): string {
  const last = previous === null ? Number.NaN : Date.parse(previous);
  return new Date(
    Number.isFinite(last) ? Math.max(now.getTime(), last + 1) : now.getTime(),
  ).toISOString();
}

async function assertSource(tx: TxStore, table: Table, input: AtomicBaselineInput): Promise<void> {
  const row = (await tx.get(table, input.snapshotId)) as unknown as Snapshot | null;
  const origin = row?.inherited ? row.sourceBuildId : row?.buildId;
  if (
    !row ||
    row.projectId !== input.projectId ||
    row.storyId !== input.storyId ||
    row.viewportName !== input.viewport ||
    (row.browser ?? DEFAULT_BROWSER) !== input.browser ||
    row.screenshotPath !== input.originalPath ||
    origin !== input.sourceBuildId
  ) {
    throw new BaselineWriteConflict("Source snapshot changed during promotion; retry");
  }
}
