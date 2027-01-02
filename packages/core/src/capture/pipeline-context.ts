import type { Logger } from "pino";
import type { RenderedSnapshot } from "../adapters/capture-runner.ts";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { ImageEngine } from "../adapters/image-engine.ts";
import type { StorageAdapter } from "../adapters/storage.ts";
import type { Viewport } from "../adapters/story-source.ts";
import type { BaselineMap } from "../models/baseline-map.ts";
import type { BaselineTables } from "../models/baseline.ts";
import type { BuildTables } from "../models/build.ts";
import type { AttemptLogRecorder } from "../models/capture-attempt.ts";
import type { JobHold } from "../models/job-hold.ts";
import type { SnapshotTables } from "../models/snapshot.ts";
import type { Build } from "../schema/build.ts";
import type { Project } from "../schema/project.ts";
import type { SecretInput } from "../utils/encrypt.ts";
import type { InheritedStory } from "./affected.ts";
import type { CaptureProgress } from "./progress.ts";

/** Snapshots persisted at once: each decodes two PNGs for the diff, so unbounded fan-out spikes memory. */
export const PERSIST_CONCURRENCY = 4;

/** Table handles required by the capture pipeline. */
export type PipelineTables = BuildTables & BaselineTables & SnapshotTables;

/** Persistence inputs for a completed capture run. */
export interface CaptureContext {
  /** Database adapter. */
  db: DatabaseAdapter;
  /** The running job's hold: what the run writes applies only while it lasts (#1192). */
  hold?: JobHold | undefined;
  /** Table handles. */
  tables: PipelineTables;
  /** Storage adapter. */
  storage: StorageAdapter;
  /** The runner's image engine: compares each capture with its baseline. */
  images: ImageEngine;
  /** The project being captured. */
  project: Project;
  /** The build being captured. */
  build: Build;
  /** Viewports at which stories were captured. */
  viewports: Viewport[];
  /** Engines captured this run, primary first (default: chromium only). */
  browsers?: string[];
  /** Secondary engines with no baselines yet; worked out by `persistCapture`, or fixed up front by a shard plan. */
  freshBrowsers?: ReadonlySet<string>;
  /** The pass's baselines, loaded once by `persistRendered`; absent, each snapshot resolves its own. */
  baselineMap?: BaselineMap;
  /** Screenshot buffers produced by the capture renderer. */
  captures: RenderedSnapshot[];
  /** Stories inheriting their baseline without rendering (affected capture). */
  inherited?: InheritedStory[];
  /** Optional logger for capture diagnostics. */
  logger?: Logger;
  /** Optional per-attempt log recorder (mirrors logger lines into the DB). */
  recordLog?: AttemptLogRecorder;
  /** Called per snapshot persisted, so the job's lease sees a long diff phase making progress. */
  progress?: CaptureProgress | undefined;
  /** Server secret for decrypting webhook secrets at send time. */
  secret?: SecretInput;
}
