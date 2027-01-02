/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
/**
 * What the Defaults tab and the project settings marker know about each shelf default (ADR 0055,
 * decision 5): its label, how it reads from and writes to a form, and how a project's own value is
 * compared with it. Pure: no store, no rendering.
 */
import { parseBrowsers, parseModesAllowlist } from "@storyshelf/core/capture";
import type { ShelfDefaults } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";

/** How a field is typed into the form. */
export type DefaultKind = "number" | "boolean" | "lines" | "viewports";

/** One shelf default: the key of `ShelfDefaultsSchema`, its label and its form shape. */
export interface DefaultField {
  key: keyof ShelfDefaults;
  label: string;
  kind: DefaultKind;
  hint: string;
}

/** The fields in the order the tab shows them (the order of ADR 0055, decision 3). */
export const DEFAULT_FIELDS: readonly DefaultField[] = [
  {
    key: "pixelThreshold",
    label: "Pixel threshold",
    kind: "number",
    hint: "Per-pixel color distance 0–1.",
  },
  { key: "maxDiffRatio", label: "Max diff ratio", kind: "number", hint: "Allowed diff ratio 0–1." },
  {
    key: "browsers",
    label: "Browsers",
    kind: "lines",
    hint: "One capture target per line, primary first (up to 3).",
  },
  {
    key: "viewports",
    label: "Viewports",
    kind: "viewports",
    hint: "One per line as name WIDTHxHEIGHT. A new project that copies these no longer uses the server's viewport fallback.",
  },
  {
    key: "modesAllowlist",
    label: "Mode allowlist",
    kind: "lines",
    hint: "One mode name per line.",
  },
  { key: "runA11y", label: "Accessibility checks (axe)", kind: "boolean", hint: "" },
  { key: "runTests", label: "Run Storybook tests (.test())", kind: "boolean", hint: "" },
  { key: "executePlay", label: "Interaction tests (play)", kind: "boolean", hint: "" },
  { key: "playTimeoutMs", label: "Play timeout (ms)", kind: "number", hint: "1000–30000." },
  { key: "detectUnstable", label: "Detect unstable renders", kind: "boolean", hint: "" },
  { key: "cancelSuperseded", label: "Cancel superseded builds", kind: "boolean", hint: "" },
  { key: "reviewEnabled", label: "Review", kind: "boolean", hint: "" },
  { key: "reviewApprovals", label: "Approvals required", kind: "number", hint: "1–20." },
  {
    key: "requireVerifiedDefault",
    label: "Verify default-branch builds with the git host",
    kind: "boolean",
    hint: "",
  },
  {
    key: "storybookUrlTtlSeconds",
    label: "Signed Storybook URL lifetime (seconds)",
    kind: "number",
    hint: "",
  },
];

/** The value of a field as text for its form control; empty is "not set". */
export function formText(field: DefaultField, value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (field.kind === "viewports") {
    const viewports = value as { name: string; width: number; height: number }[];
    return viewports.map((v) => `${v.name} ${v.width}x${v.height}`).join("\n");
  }
  if (field.kind === "lines") {
    return (value as string[]).join("\n");
  }
  return typeof value === "number" || typeof value === "string"
    ? String(value)
    : JSON.stringify(value);
}

/** A default as plain text for prose ("Not set" when it has no value). */
export function describeDefault(field: DefaultField, value: unknown): string {
  if (value === undefined) {
    return "Not set";
  }
  if (field.kind === "boolean") {
    return value === true ? "On" : "Off";
  }
  return formText(field, value).replaceAll("\n", ", ");
}

/** What the form posted for one field, as the value `ShelfDefaultsSchema` validates; `undefined` is "not set". */
export function readFormValue(field: DefaultField, raw: string): unknown {
  const text = raw.trim();
  if (text === "") {
    return undefined;
  }
  if (field.kind === "boolean") {
    return text === "true" ? true : text === "false" ? false : text;
  }
  if (field.kind === "number") {
    return Number.isNaN(Number(text)) ? text : Number(text);
  }
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return field.kind === "viewports" ? lines.map((line) => readViewport(line)) : lines;
}

const VIEWPORT_LINE = /^(?<name>\S+)\s+(?<width>\d+)x(?<height>\d+)$/u;

/** One `name WIDTHxHEIGHT` line; a malformed line stays text, so the schema refuses it by key. */
function readViewport(line: string): unknown {
  const groups = VIEWPORT_LINE.exec(line)?.groups;
  if (groups === undefined) {
    return line;
  }
  return { name: groups["name"], width: Number(groups["width"]), height: Number(groups["height"]) };
}

function parseViewports(raw: string | null | undefined): unknown {
  try {
    return raw ? (JSON.parse(raw) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

type Reader = (project: Project) => unknown;

const on = (value: boolean | null | undefined): boolean => value !== false;

/** How to read the project's own value for each default's key, in the shape the default holds. */
const PROJECT_VALUES: Record<keyof ShelfDefaults, Reader> = {
  pixelThreshold: (project) => project.pixelThreshold,
  maxDiffRatio: (project) => project.maxDiffRatio,
  playTimeoutMs: (project) => project.playTimeoutMs,
  browsers: (project) => parseBrowsers(project.browsers) ?? [project.browser ?? "chromium"],
  viewports: (project) => parseViewports(project.viewports),
  modesAllowlist: (project) => parseModesAllowlist(project.modesAllowlist) ?? [],
  runTests: (project) => project.runTests === true,
  executePlay: (project) => project.executePlay,
  runA11y: (project) => on(project.runA11y),
  detectUnstable: (project) => on(project.detectUnstable),
  cancelSuperseded: (project) => on(project.cancelSuperseded),
  reviewEnabled: (project) => on(project.reviewEnabled),
  requireVerifiedDefault: (project) => on(project.requireVerifiedDefault),
  reviewApprovals: (project) => project.reviewApprovals ?? 1,
  storybookUrlTtlSeconds: (project) => project.storybookUrlTtlSeconds ?? undefined,
};

/** The project's own value for a default's key. */
export function projectValue(project: Project, key: keyof ShelfDefaults): unknown {
  return PROJECT_VALUES[key](project);
}

/** Whether the project's value for `key` differs from a set shelf default (false when none is set). */
export function differsFromDefault(
  project: Project,
  key: keyof ShelfDefaults,
  defaults: ShelfDefaults,
): boolean {
  const wanted = defaults[key];
  return (
    wanted !== undefined && JSON.stringify(projectValue(project, key)) !== JSON.stringify(wanted)
  );
}

/** How many of `projects` differ from the default of each key that is set. */
export function differingCounts(
  projects: readonly Project[],
  defaults: ShelfDefaults,
): Partial<Record<keyof ShelfDefaults, number>> {
  const counts: Partial<Record<keyof ShelfDefaults, number>> = {};
  for (const field of DEFAULT_FIELDS) {
    if (defaults[field.key] !== undefined) {
      counts[field.key] = projects.filter((p) => differsFromDefault(p, field.key, defaults)).length;
    }
  }
  return counts;
}

/** The text a settings field gains when its value differs from the shelf default, else empty. */
export function differsNote(
  project: Project,
  key: keyof ShelfDefaults,
  defaults: ShelfDefaults | undefined,
): string {
  const field = DEFAULT_FIELDS.find((entry) => entry.key === key);
  if (
    defaults === undefined ||
    field === undefined ||
    !differsFromDefault(project, key, defaults)
  ) {
    return "";
  }
  return ` Differs from the shelf default (${describeDefault(field, defaults[key])}).`;
}
