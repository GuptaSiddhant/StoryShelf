/**
 * What an environment mismatch does to a build's `testing` status (ADR 0038): a snapshot of a
 * feature-branch build was compared with a baseline from a known different capture environment.
 * By default it is only named; a project with `strictEnvironment` fails the check, and a visual
 * approval does not lift that.
 */
import { isMismatchRow } from "../../models/migrated-row.ts";
import type { BuildStateInput, BuildStateSource, DesiredStatus } from "./build-state.ts";

type Outcome = Pick<DesiredStatus, "state" | "description">;

/** Snapshots with a known mismatch, and whether the project blocks on them. */
export interface EnvironmentMismatch {
  snapshots: number;
  blocks: boolean;
}

/** Statuses with a complete comparison: before them the count would still move. */
const COMPARED: ReadonlySet<string> = new Set(["reviewing", "approved", "rejected"]);

/** The build's mismatch, or undefined when there is none to name. */
export function mismatchOf(input: BuildStateInput): EnvironmentMismatch | undefined {
  const { build, flags } = input;
  if (!flags.testing || !COMPARED.has(build.status)) {
    return undefined;
  }
  const snapshots = (input.changes ?? []).filter((change) => isMismatchRow(change, build)).length;
  return snapshots === 0 ? undefined : { snapshots, blocks: input.strictEnvironment === true };
}

/** GitHub refuses a commit status whose description is longer. */
export const MAX_DESCRIPTION = 140;

/** `description` with the mismatch named after it, or as it was when that would not fit. */
function withSuffix(outcome: Outcome, suffix: string): Outcome {
  const description = `${outcome.description}; ${suffix}`;
  return description.length > MAX_DESCRIPTION ? outcome : { ...outcome, description };
}

/** `environment mismatch in 3 snapshots`. */
function mismatchText(count: number): string {
  return `environment mismatch in ${String(count)} snapshot${count === 1 ? "" : "s"}`;
}

/**
 * The `testing` outcome with the mismatch taken into account. Only an accepted build can turn from
 * green to red: an open review stays pending, and a rejected, failed or cancelled build keeps the
 * outcome it has for its own reason.
 */
export function withMismatch(outcome: Outcome, input: BuildStateInput): Outcome {
  const mismatch = mismatchOf(input);
  if (mismatch === undefined || input.build.status === "rejected") {
    return outcome;
  }
  const text = mismatchText(mismatch.snapshots);
  if (!mismatch.blocks) {
    return withSuffix(outcome, text);
  }
  return input.build.status === "approved"
    ? { state: "failure", description: `Blocked: ${text}, not a pixel change` }
    : withSuffix(outcome, `${text} also blocks`);
}

/** Whether a skipped build repeats an accepted build that its project blocks (ADR 0044). */
export function sourceBlocked(
  input: Pick<BuildStateInput, "flags" | "strictEnvironment">,
  source: BuildStateSource | undefined,
): boolean {
  return (
    input.flags.testing &&
    input.strictEnvironment === true &&
    source?.status === "approved" &&
    (source.environmentMismatches ?? 0) > 0
  );
}

/** The comment's paragraph about the mismatch; it names the way out when the project blocks. */
export function mismatchSection(mismatch: EnvironmentMismatch | undefined): string[] {
  if (mismatch === undefined) {
    return [];
  }
  const { snapshots, blocks } = mismatch;
  const what = `**Environment mismatch:** ${String(snapshots)} ${
    snapshots === 1 ? "snapshot was" : "snapshots were"
  } compared with a baseline from a different capture environment.`;
  return [
    blocks
      ? `⛔ ${what} This project blocks the check on that, and approving the visual changes does not lift it. Capture the default branch in the new environment, then re-diff this build or push a commit.`
      : `⚠️ ${what} A difference may come from the environment rather than the code.`,
  ];
}
