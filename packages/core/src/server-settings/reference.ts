/**
 * The website's configuration reference (ADR 0056, plan step 5), generated from the registry that
 * also produces the config file's JSON Schema, so the page cannot drift from what the server reads.
 * `apps/website/src/content/docs/guides/config-reference.md` is the committed copy; a test fails when
 * the two differ (`nub packages/core/scripts/server-config-reference.ts` rewrites it).
 */
import { z } from "zod";
import { SETTING_KINDS } from "./kinds.ts";
import { NON_CONFIG_NAMES } from "./non-config.ts";
import { FILE_SETTINGS, SERVER_SETTINGS } from "./registry.ts";
import type { ServerSetting } from "./types.ts";

/** Where the committed page lives, relative to the repository root. */
export const SERVER_CONFIG_REFERENCE_PATH =
  "apps/website/src/content/docs/guides/config-reference.md";

type Node = Record<string, unknown>;

/** The top-level key a group of settings shares, with the heading the page gives it. */
const GROUP_TITLES: Readonly<Record<string, string>> = {
  "": "Server",
  storybookHosting: "Storybook hosting",
  outbound: "Outbound URLs",
  observability: "Observability",
  database: "Database",
  storage: "Storage",
  auth: "Authentication",
  branding: "Branding and sign-in text",
  capture: "Capture",
  imageEngine: "Image engine",
  remoteBrowsers: "Remote browsers",
  retention: "Retention",
  uploads: "Uploads",
  builds: "Builds",
  ai: "AI insights",
  notifications: "Notifications",
  integrations: "Integrations",
  design: "Design tools",
  git: "Git hosts",
};

/** The group of a key (`capture.concurrency`, or a list item `remoteBrowsers[0].name`): id and docs title. */
export function settingGroupOf(key: string): { id: string; title: string } {
  const id = groupOf(key.replaceAll(/\[\d+\]/gu, "[]"));
  return { id, title: GROUP_TITLES[id] ?? id };
}

function code(text: string): string {
  return `\`${text}\``;
}

function range(node: Node): string {
  const min = node["minimum"] ?? node["exclusiveMinimum"];
  const max = node["maximum"];
  const floor = node["exclusiveMinimum"] === undefined ? min : Number(min) + 1;
  if (typeof max === "number" && max < Number.MAX_SAFE_INTEGER && typeof floor === "number") {
    return `${floor} to ${max}`;
  }
  return typeof floor === "number" ? `${floor} or more` : "";
}

/** A short, human type for one JSON Schema node. */
function typeText(node: Node): string {
  const variants = node["anyOf"] ?? node["oneOf"];
  if (Array.isArray(variants)) {
    return [...new Set(variants.map((item) => typeText(item as Node)))].join(" or ");
  }
  if (node["const"] !== undefined) return code(JSON.stringify(node["const"]));
  if (Array.isArray(node["enum"])) {
    return node["enum"].map((item) => code(JSON.stringify(item))).join(" or ");
  }
  return scalarType(node);
}

/** The type of a node that is not a union, a constant or an enum. */
function scalarType(node: Node): string {
  const type = node["type"];
  if (type === "string") return node["format"] === "uri" ? "URL" : "text";
  if (type === "integer") {
    const bounds = range(node);
    return bounds === "" ? "whole number" : `whole number, ${bounds}`;
  }
  if (type === "boolean") return "`true` or `false`";
  if (type === "array") return `list of ${typeText((node["items"] ?? {}) as Node)}`;
  if (type === "number" || type === "object") return type;
  return type === "null" ? "`null`" : "any";
}

function typeOf(setting: ServerSetting): string {
  const { $schema: _dialect, ...node } = z.toJSONSchema(setting.schema, {
    io: "input",
    unrepresentable: "throw",
  }) as Node;
  return typeText(node);
}

/** The value as the page shows it: inline JSON, or a fenced block when it spans lines. */
function jsonValue(value: unknown): string {
  return code(JSON.stringify(value));
}

/** A key's group: its first path segment, or the server group for a top-level scalar. */
function groupOf(key: string): string {
  const first = key.split(".")[0] ?? key;
  const name = first.replace("[]", "");
  return key.includes(".") || key.includes("[]") ? name : "";
}

function settingBlock(setting: ServerSetting): string[] {
  return [
    `#### ${code(setting.key)}`,
    "",
    setting.description,
    "",
    `- **Type:** ${typeOf(setting)}`,
    `- **Default:** ${setting.default === undefined ? "none" : jsonValue(setting.default)}`,
    `- **Example:** ${jsonValue(setting.example)}`,
    "",
  ];
}

function groupedSettings(): string[] {
  const groups = new Map<string, ServerSetting[]>();
  for (const setting of FILE_SETTINGS) {
    const group = groupOf(setting.key);
    groups.set(group, [...(groups.get(group) ?? []), setting]);
  }
  const lines: string[] = [];
  for (const [group, settings] of groups) {
    lines.push(`### ${GROUP_TITLES[group] ?? group}`, "");
    for (const setting of settings) lines.push(...settingBlock(setting));
  }
  return lines;
}

function secretLines(): string[] {
  const lines: string[] = [];
  const secrets: readonly ServerSetting[] = SERVER_SETTINGS.filter((row) => row.secret);
  for (const setting of secrets) {
    const names = setting.env.map((name) => code(name)).join(", ");
    const fileVariant =
      setting.envFile === true
        ? ` Also read from the file named by ${setting.env.map((name) => code(`${name}_FILE`)).join(", ")}.`
        : "";
    lines.push(`- ${names} (${code(setting.key)}): ${setting.description}${fileVariant}`);
  }
  return lines;
}

function otherEnvLines(): string[] {
  return NON_CONFIG_NAMES.filter(
    (row) => row.reason === "break-glass" || row.reason === "config-location",
  ).map((row) => `- ${code(row.name)}: ${row.note}`);
}

function kindLines(): string[] {
  const lines: string[] = [];
  for (const [part, kinds] of Object.entries(SETTING_KINDS)) {
    lines.push(`### ${code(part)}`, "");
    for (const row of kinds) {
      const peers = row.peers.length === 0 ? "no extra packages" : row.peers.map(code).join(", ");
      lines.push(`- ${code(row.kind)}: ${row.description} Needs ${peers}.`);
    }
    lines.push("");
  }
  return lines;
}

const INTRO = [
  "This page is generated from the server settings registry, the same source as the",
  "[JSON Schema](/guides/config/#the-config-file) your editor reads, so it lists exactly the keys",
  "`storyshelf.server.jsonc` accepts. Every setting has one home: the file, or for a secret the",
  "environment. To change this page, change the registry and run",
  "`nub packages/core/scripts/server-config-reference.ts`.",
];

/** The reference page, frontmatter included. */
export function serverConfigReference(): string {
  const lines = [
    "---",
    "title: Configuration reference",
    "description: Every key of storyshelf.server.jsonc with its type, default and example, the secrets that stay in the environment, and the kinds of pluggable parts.",
    "---",
    "",
    ...INTRO,
    "",
    "## Settings in the file",
    "",
    ...groupedSettings(),
    "## Secrets in the environment",
    "",
    "A secret is never in the file. Each name below is read from the environment, or from the file a",
    "`<NAME>_FILE` variable points to where the entry says so. The list is closed.",
    "",
    ...secretLines(),
    "",
    "## Other environment variables",
    "",
    "These locate the file or are break-glass switches an operator flips without a commit. Platform",
    "values (`PORT`, `DATABASE_URL`, `AWS_*`, the cloud SDK variables) are read as the platform defines",
    "them.",
    "",
    ...otherEnvLines(),
    "",
    "## Kinds of pluggable parts",
    "",
    "A part's `kind` comes from a closed list; the file never names a module. In the stock image every",
    "kind's packages are installed. In a `create-storyshelf` project, install the ones a kind needs.",
    "",
    ...kindLines(),
  ];
  return `${lines.join("\n").trimEnd()}\n`;
}
