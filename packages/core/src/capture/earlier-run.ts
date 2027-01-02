/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
/** What a new run of a build does with what an earlier run left: a retry, or a redelivered job. */
import { BuildModel } from "../models/build.ts";
import { CaptureAttemptModel } from "../models/capture-attempt.ts";
import { InsightModel } from "../models/insight.ts";
import { SnapshotModel } from "../models/snapshot.ts";
import type { Build } from "../schema/build.ts";
import { JobAbortedError } from "../utils/job-aborted.ts";
import type { CaptureJobOptions } from "./orchestrator.ts";

/** The build as this run loaded it, and where its rows live. */
interface RunTarget {
  options: Pick<CaptureJobOptions, "db" | "tables" | "hold">;
  build: Build;
}

/**
 * Drop the snapshots an earlier run of the build stored, right before this run stores its own. The
 * verdicts given on them go too, because they were given on other images; comments move to their
 * story ({@link SnapshotModel.removeForBuild}) and the cached insights, which describe the dropped
 * result, are removed. Images in storage and baselines are not touched.
 *
 * A run whose build was cancelled or retried meanwhile must not drop a newer run's rows, nor the
 * result a cancelled retry leaves in place: it stops here with a {@link JobAbortedError}. So does a
 * run whose job a later attempt holds, which the capture generation does not show (#1192).
 */
export async function dropEarlierResult(target: RunTarget): Promise<void> {
  const { db, tables, hold } = target.options;
  const snapshots = new SnapshotModel(db, tables, hold);
  if ((await snapshots.listByBuildPick(target.build.id, ["id"])).length === 0) return;
  if (!(await isCurrentRun(target))) {
    throw new JobAbortedError(new Error("the build was cancelled or retried during its capture"));
  }
  await snapshots.removeForBuild(target.build.id);
  await new InsightModel(db).removeForBuild(target.build.id);
}

/**
 * Close the attempts an earlier run left open (its worker died): only the newest run's own attempt
 * is ever closed by its end.
 */
export async function closeEarlierAttempts(
  target: RunTarget,
  attemptId: string | undefined,
  reason: string,
): Promise<void> {
  if (!(await isCurrentRun(target))) return;
  const { db, tables, hold } = target.options;
  await hold?.check();
  await new CaptureAttemptModel(db, tables).closeOthers(target.build.id, attemptId ?? null, reason);
}

/** Whether the build is still at the run this worker started: not cancelled, not retried since. */
async function isCurrentRun({ options, build }: RunTarget): Promise<boolean> {
  const now = await new BuildModel(options.db, options.tables).get(build.id);
  return (
    now !== null &&
    now.status !== "cancelled" &&
    (now.captureGeneration ?? 0) === (build.captureGeneration ?? 0)
  );
}
