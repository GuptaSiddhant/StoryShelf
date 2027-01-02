import { z } from "zod";
import { buildPath, type ToolDef } from "./types.ts";

const SNAPSHOT_FIELDS = [
  "id",
  "storyId",
  "storyTitle",
  "storyName",
  "viewportName",
  "mode",
  "status",
  "diffPixels",
  "diffRatio",
  "diffPassed",
  "inherited",
  "reviewedBy",
] as const;

/** What the capture recorded about its environment next to the baseline's. */
interface RecordedChange {
  changed?: unknown;
  migration?: unknown;
}

function recordedChange(snapshot: Record<string, unknown>): RecordedChange | null {
  const raw = snapshot["envChange"];
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw) as RecordedChange | null;
  } catch {
    return null;
  }
}

/** Whether the snapshot moved its baseline to a new capture environment; its status is not a pixel verdict. */
function isMigrated(snapshot: Record<string, unknown>): boolean {
  return Boolean(recordedChange(snapshot)?.migration);
}

/** Whether a known component of the environment changed and the baseline was not moved because of it. */
function isUnmigratedChange(snapshot: Record<string, unknown>): boolean {
  const change = recordedChange(snapshot);
  const changed = Array.isArray(change?.changed) ? change.changed : [];
  return !change?.migration && changed.some((field) => field !== "unknown");
}

/**
 * The snapshots of a feature-branch build compared with a baseline from another capture environment.
 * A default-branch build has none: a row there without the migration marker is an old migration.
 */
async function mismatchedIds(
  rows: Record<string, unknown>[],
  isDefaultBuild: () => Promise<boolean>,
): Promise<Set<unknown>> {
  const changed = rows.filter((row) => isUnmigratedChange(row));
  return new Set(
    changed.length > 0 && !(await isDefaultBuild()) ? changed.map((row) => row["id"]) : [],
  );
}

/** The fields an agent needs, marked when the environment of the snapshot or its baseline changed. */
function trimmed(
  snapshot: Record<string, unknown>,
  mismatched: ReadonlySet<unknown>,
): Record<string, unknown> {
  const fields = Object.fromEntries(SNAPSHOT_FIELDS.map((key) => [key, snapshot[key]]));
  return {
    ...fields,
    ...(isMigrated(snapshot) ? { environmentMigrated: true } : {}),
    ...(mismatched.has(snapshot["id"]) ? { environmentMismatch: true } : {}),
  };
}

export const listSnapshots: ToolDef = {
  name: "list_snapshots",
  title: "List snapshots",
  description:
    "List the story snapshots of a build with diff metrics (pixels, ratio, pass/fail) and review status. By default only changed/new/pending/rejected snapshots are returned; set includeUnchanged for all. environmentMigrated marks a snapshot (and counts them in the build) whose baseline moved because the browser, fonts or host changed: its status is then not proof of unchanged pixels. environmentMismatch marks (and counts) a feature-branch snapshot compared with a baseline from a different environment: a difference may come from the environment, and a project with strictEnvironment fails its check on it even when approved. Approving is intentionally not available: a human approves in the StoryShelf UI.",
  readOnly: true,
  routeClass: "testing",
  input: {
    project: z.string().optional().describe("Project slug (defaults to SHELF_SLUG)"),
    buildId: z.string().describe("Build id (ULID)"),
    includeUnchanged: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).default(100),
  },
  run: async (client, args) => {
    const all = await client.get<Record<string, unknown>[]>(`${buildPath(client, args)}/snapshots`);
    const wanted = args["includeUnchanged"]
      ? all
      : all.filter((s) => s["status"] !== "unchanged" && s["status"] !== "approved");
    const mismatched = await mismatchedIds(all, async () => {
      const build = await client.get<Record<string, unknown>>(buildPath(client, args));
      return build["isDefault"] === true;
    });
    const limit = Number(args["limit"] ?? 100);
    return {
      total: all.length,
      returned: Math.min(wanted.length, limit),
      environmentMigrated: all.filter((s) => isMigrated(s)).length,
      environmentMismatch: mismatched.size,
      snapshots: wanted.slice(0, limit).map((s) => trimmed(s, mismatched)),
    };
  },
};

export const snapshotTools: ToolDef[] = [listSnapshots];
