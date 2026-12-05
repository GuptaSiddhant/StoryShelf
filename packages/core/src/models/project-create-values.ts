/** The column values a new project starts with: explicit input, else the shelf default (ADR 0055). */
import { UserFacingError } from "../utils/user-facing-error.ts";
import type { ShelfDefaults } from "./shelf-defaults.ts";

/** Settings a create request may set; the same names as {@link ShelfDefaults}. */
export interface ProjectSettingsInput {
  pixelThreshold?: number;
  maxDiffRatio?: number;
  /** Capture targets, primary first (max 3). */
  browsers?: string[];
  viewports?: { name: string; width: number; height: number }[];
  modesAllowlist?: string[];
  runA11y?: boolean;
  runTests?: boolean;
  executePlay?: boolean;
  playTimeoutMs?: number;
  detectUnstable?: boolean;
  cancelSuperseded?: boolean;
  reviewEnabled?: boolean;
  reviewApprovals?: number;
  requireVerifiedDefault?: boolean;
  storybookUrlTtlSeconds?: number;
}

/** Options of a create beyond the input. */
export interface ProjectCreateOptions {
  /** The shelf defaults, read by the caller; the model never reads the table itself. */
  defaults?: ShelfDefaults;
  /**
   * Refuses targets the runner cannot capture (the app's `assertTargetsSelectable`, which reads
   * `runnerTargets()`). Called only for targets copied from the defaults: an explicit target was
   * checked by the caller already. Its refusal is reported as naming the default.
   */
  assertTargets?: (targets: string[]) => void | Promise<void>;
}

const SETTING_KEYS = [
  "pixelThreshold",
  "maxDiffRatio",
  "browsers",
  "viewports",
  "modesAllowlist",
  "runA11y",
  "runTests",
  "executePlay",
  "playTimeoutMs",
  "detectUnstable",
  "cancelSuperseded",
  "reviewEnabled",
  "reviewApprovals",
  "requireVerifiedDefault",
  "storybookUrlTtlSeconds",
] as const satisfies readonly (keyof ShelfDefaults & keyof ProjectSettingsInput)[];

/**
 * The settings of a new project, by precedence (ADR 0055, decision 4): an explicit value, then the
 * shelf default. A setting neither gives is left out, so the database default applies.
 */
export async function settingsForCreate(
  input: ProjectSettingsInput,
  options: ProjectCreateOptions = {},
): Promise<Record<string, unknown>> {
  const defaults = options.defaults ?? {};
  const chosen: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    const value = input[key] ?? defaults[key];
    if (value !== undefined) {
      chosen[key] = value;
    }
  }
  if (input.browsers === undefined && defaults.browsers !== undefined) {
    await assertDefaultTargets(defaults.browsers, options.assertTargets);
  }
  return columnsOf(chosen);
}

/** Targets copied from the defaults must render now; the refusal names the default. */
async function assertDefaultTargets(
  targets: string[],
  assertTargets: ProjectCreateOptions["assertTargets"],
): Promise<void> {
  try {
    await assertTargets?.(targets);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "refused";
    throw new UserFacingError(
      `The shelf default "browsers" cannot be used for a new project: ${reason}`,
    );
  }
}

/** Serialise list settings the way the settings pages store them. */
function columnsOf(chosen: Record<string, unknown>): Record<string, unknown> {
  const { browsers, viewports, modesAllowlist, ...rest } = chosen;
  const columns = { ...rest };
  if (Array.isArray(browsers)) {
    columns["browser"] = browsers[0];
    columns["browsers"] = browsers.length > 1 ? JSON.stringify([...new Set(browsers)]) : null;
  }
  if (viewports !== undefined) {
    columns["viewports"] = JSON.stringify(viewports);
  }
  if (modesAllowlist !== undefined) {
    columns["modesAllowlist"] = JSON.stringify(modesAllowlist);
  }
  return columns;
}
