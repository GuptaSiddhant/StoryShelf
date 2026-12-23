import { settingGroupOf, type EffectiveSetting } from "@storyshelf/core/config";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import { docsUrl } from "../docs-urls.ts";
import {
  Absent,
  Badge,
  Button,
  Card,
  EmptyState,
  Meta,
  SectionTitle,
  Table,
  VStack,
} from "../ui/components.tsx";

const urls = createUrlBuilder("/");

/** What the Server tab's Configuration card shows: the file's origin and every setting's line. */
export interface ServerConfigView {
  /** The config file's location, or null when there is none (environment and defaults only). */
  location: string | null;
  /** Safe-to-print lines from `effectiveSettings`: a secret is `set`/`unset`, never its value. */
  settings: readonly EffectiveSetting[];
}

/** The groups the card shows before "All settings" (the website's table order). */
const TOP_GROUPS: ReadonlySet<string> = new Set([
  "",
  "retention",
  "uploads",
  "capture",
  "outbound",
  "integrations",
]);

interface GroupView {
  id: string;
  title: string;
  rows: EffectiveSetting[];
}

/** The settings in groups, in registry order; `all` false keeps only the top groups. */
export function groupSettings(settings: readonly EffectiveSetting[], all: boolean): GroupView[] {
  const groups = new Map<string, GroupView>();
  for (const row of settings) {
    const { id, title } = settingGroupOf(row.key);
    if (!all && !TOP_GROUPS.has(id)) continue;
    const group = groups.get(id) ?? { id, title, rows: [] };
    group.rows.push(row);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/** The reference page's anchor for a key (a list item's index reads as `[]`). */
function docsLink(row: EffectiveSetting): string {
  // A secret has no heading of its own: the reference lists them under one.
  if (row.secret) return docsUrl("guides/config-reference/#secrets-in-the-environment");
  const key = row.key;
  const slug = key
    .replaceAll(/\[\d+\]/gu, "[]")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}_ -]/gu, "")
    .replaceAll(" ", "-");
  return docsUrl(`guides/config-reference/#${slug}`);
}

function sourceOf(row: EffectiveSetting): string {
  if (row.source === "env") return row.envName === undefined ? "Env" : `Env ${row.envName}`;
  return row.source === "file" ? "File" : "Default";
}

function SettingRow(props: {
  row: EffectiveSetting;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { row } = props;
  const unset = row.display === "unset";
  return (
    <tr>
      <td>
        <a href={docsLink(row)} rel="noopener">
          <code>{row.key}</code>
        </a>
      </td>
      <td class="max-w-cell truncate">
        {unset ? (
          <Absent />
        ) : row.secret ? (
          <Badge tone="success">Set</Badge>
        ) : (
          <code>{row.display}</code>
        )}
      </td>
      <td>
        <Badge tone={row.source === "default" ? "neutral" : "info"}>{sourceOf(row)}</Badge>
      </td>
    </tr>
  );
}

function GroupTable(props: { group: GroupView }): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { group } = props;
  return (
    <div>
      <SectionTitle level={3}>{group.title}</SectionTitle>
      <Table label={group.title}>
        <table>
          <thead>
            <tr>
              <th>Setting</th>
              <th>Value</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {group.rows.map((row) => (
              <SettingRow key={row.key} row={row} />
            ))}
          </tbody>
        </table>
      </Table>
    </div>
  );
}

/** System → Server: the effective configuration and where each value came from (ADR 0056, #1530). */
export function ConfigurationCard(props: {
  config: ServerConfigView;
  all: boolean;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { config, all } = props;
  const groups = groupSettings(config.settings, all);
  return (
    <Card>
      <SectionTitle>Configuration</SectionTitle>
      <Meta>
        {config.location === null
          ? "No config file: values come from the environment or their defaults."
          : `Config file: ${config.location}.`}{" "}
        A secret shows only as set or unset.
      </Meta>
      {groups.length === 0 ? (
        <EmptyState description="No settings to show." />
      ) : (
        <VStack gap="lg">
          {groups.map((group) => (
            <GroupTable key={group.id} group={group} />
          ))}
        </VStack>
      )}
      <div>
        <Button href={urls.admin("server", all ? {} : { all: "1" })} variant="secondary" size="sm">
          {all ? "Show top settings" : "All settings"}
        </Button>
      </div>
    </Card>
  );
}
