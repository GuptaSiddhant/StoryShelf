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

/** Whether the snapshot moved its baseline to a new capture environment; its status is not a pixel verdict. */
function isMigrated(snapshot: Record<string, unknown>): boolean {
  const raw = snapshot["envChange"];
  if (typeof raw !== "string") return false;
  try {
    return Boolean((JSON.parse(raw) as { migration?: unknown } | null)?.migration);
  } catch {
    return false;
  }
}

/** The fields an agent needs, marked when the snapshot is an environment migration. */
function trimmed(snapshot: Record<string, unknown>): Record<string, unknown> {
  const fields = Object.fromEntries(SNAPSHOT_FIELDS.map((key) => [key, snapshot[key]]));
  return isMigrated(snapshot) ? { ...fields, environmentMigrated: true } : fields;
}

export const listSnapshots: ToolDef = {
  name: "list_snapshots",
  title: "List snapshots",
  description:
    "List the story snapshots of a build with diff metrics (pixels, ratio, pass/fail) and review status. By default only changed/new/pending/rejected snapshots are returned; set includeUnchanged for all. environmentMigrated marks a snapshot (and counts them in the build) whose baseline moved because the browser, fonts or host changed: its status is then not proof of unchanged pixels. Approving is intentionally not available: a human approves in the StoryShelf UI.",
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
    const limit = Number(args["limit"] ?? 100);
    return {
      total: all.length,
      returned: Math.min(wanted.length, limit),
      environmentMigrated: all.filter((s) => isMigrated(s)).length,
      snapshots: wanted.slice(0, limit).map((s) => trimmed(s)),
    };
  },
};

export const snapshotTools: ToolDef[] = [listSnapshots];
