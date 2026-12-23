import type { MigrationDecision } from "@storyshelf/core/adapter/database";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { ReleaseStatus } from "@storyshelf/core/utils";
import type { HtmlEscapedString } from "hono/utils/html";
import { whatsNewUrl } from "../docs-urls.ts";
import { Alert, Badge, Card, Meta, SectionTitle, Stat, StatGroup } from "../ui/components.tsx";

const urls = createUrlBuilder("/");

/** Most release-note links the card lists; the rest are named by count. */
export const NOTES_SHOWN = 10;

/** What the database records about its schema, next to the running release (ADR 0053). */
export interface SchemaView {
  /** The release that last migrated the database; `null` when none is recorded. */
  recorded: string | null;
  /** What boot does with it: `migrate` (older or unrecorded), `skip` (one minor newer) or `refuse`. */
  decision: MigrationDecision;
}

/** The version and upgrade facts of System → Server and the Overview alert (#1525). */
export interface VersionView {
  running: string;
  release: ReleaseStatus;
  schema: SchemaView | null;
}

/** Whether the Overview raises "Upgrade available": the server is a minor or more behind. */
export function upgradeAvailable(
  release: ReleaseStatus | undefined,
): release is Extract<ReleaseStatus, { state: "behind" }> {
  return release?.state === "behind" && release.minorsBehind >= 1;
}

const UNKNOWN_TEXT = {
  off: "The latest-version check is off (`updateCheck.enabled` in the config file).",
  unavailable: "The latest version could not be looked up. It is checked again tomorrow.",
  "not-a-release": "This server does not run a published release, so there is nothing to compare.",
} as const;

function latestLabel(release: ReleaseStatus): string {
  return release.state === "unknown" ? "unknown" : release.latest;
}

function behindLabel(release: ReleaseStatus): string {
  if (release.state === "unknown") return "unknown";
  return release.state === "current" ? "up to date" : `${release.newer.length} release(s)`;
}

/** Release-note links for the releases between the running version and the latest. */
function ReleaseNotes(props: {
  newer: readonly string[];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const shown = props.newer.slice(-NOTES_SHOWN).toReversed();
  const hidden = props.newer.length - shown.length;
  return (
    <Meta>
      Release notes:{" "}
      {shown.map((version, index) => (
        <span key={version}>
          {index > 0 ? ", " : ""}
          <a href={whatsNewUrl(version)} rel="noopener noreferrer" target="_blank">
            {version}
          </a>
        </span>
      ))}
      {hidden > 0 ? ` and ${hidden} older` : ""}
    </Meta>
  );
}

function schemaText(schema: SchemaView, running: string): string {
  if (schema.recorded === null) return "No migration is recorded yet.";
  if (schema.decision === "skip") {
    return `Migrated by ${schema.recorded}, one minor newer than this server. Compatible (ADR 0053).`;
  }
  return schema.recorded.split(".").slice(0, 2).join(".") ===
    running.split(".").slice(0, 2).join(".")
    ? `Migrated by ${schema.recorded}. No migration is pending.`
    : `Last migrated by ${schema.recorded}; the next restart applies any pending migrations.`;
}

/** The running version, the latest published one, how far behind, and the database's schema state. */
export function VersionCard(props: {
  version: VersionView;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { running, release, schema } = props.version;
  return (
    <Card>
      <SectionTitle>Version and upgrades</SectionTitle>
      <StatGroup>
        <Stat label="Running" value={running} />
        <Stat label="Latest" value={latestLabel(release)} />
        <Stat label="Behind" value={behindLabel(release)} />
      </StatGroup>
      {release.state === "unknown" ? <Meta>{UNKNOWN_TEXT[release.reason]}</Meta> : null}
      {release.state === "behind" ? (
        <>
          <Badge tone={release.minorsBehind >= 1 ? "warning" : "neutral"}>
            {release.minorsBehind >= 1 ? "Upgrade available" : "Patch available"}
          </Badge>
          <ReleaseNotes newer={release.newer} />
          <Meta>Upgrade one minor at a time (ADR 0053).</Meta>
        </>
      ) : null}
      {schema === null ? null : <Meta>Database schema: {schemaText(schema, running)}</Meta>}
    </Card>
  );
}

/** The Overview alert for a server a minor or more behind; the patch case shows only on Server. */
export function UpgradeAlert(props: {
  release: Extract<ReleaseStatus, { state: "behind" }>;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { latest, newer } = props.release;
  return (
    <Alert tone="info" title="Upgrade available">
      Version {latest} is published and this server is {newer.length} release(s) behind. See{" "}
      <a href={urls.admin("server")}>Server</a> for the release notes.
    </Alert>
  );
}
