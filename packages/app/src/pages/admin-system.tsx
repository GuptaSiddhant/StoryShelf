import type { RunnerTarget } from "@storyshelf/core/adapter/capture-runner";
import type { RetentionPause } from "@storyshelf/core/adapter/database";
import { storybookHostingOf } from "@storyshelf/core/config";
import type { ShelfConfig } from "@storyshelf/core/config";
import type { CredentialProbe } from "@storyshelf/core/models";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { CaptureHostSummary } from "@storyshelf/core/utils";
import type { HtmlEscapedString } from "hono/utils/html";
import type { HealthReport } from "../routers/health-report.ts";
import { csrfField } from "../shell/csrf-field.tsx";
import type { RenderedContent } from "../shell/document.tsx";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  HStack,
  Meta,
  SectionTitle,
  Stat,
  StatGroup,
  Table,
  VStack,
  statusLabel,
  Absent,
  valueWithUnit,
} from "../ui/components.tsx";
import { renderAdminPage } from "./admin-layout.tsx";
import { ConfigurationCard, type ServerConfigView } from "./admin-server-config.tsx";
import { UnverifiedDefaultNotice, type UnverifiedDefaultProject } from "./admin-system-branch.tsx";
import type { IntegrationsView } from "./admin-system-integrations.tsx";
import { EnvironmentMigrationsNotice, type MigratedProject } from "./admin-system-migrations.tsx";
import { PublicOriginCard, type PublicOriginView } from "./admin-system-origin.tsx";
import { RuntimeStatusCard } from "./admin-system-status.tsx";
import { CaptureTargetsCard, type UnreachableView } from "./admin-system-targets.tsx";
import { VersionCard, type VersionView } from "./admin-system-version.tsx";
import { NotificationsPausedNotice } from "./notifications-paused.tsx";
import { RetentionPausedNotice } from "./retention-paused.tsx";

const urls = createUrlBuilder("/");
/** Data for the site-admin System page (adapters, health, safe config). */
export interface AdminSystemData {
  report: HealthReport;
  authEnabled: boolean;
  config: ShelfConfig;
  /** Active login method labels (read-only badges; empty when auth is off). */
  authMethods?: string[];
  /** Stored-credential state; null/undefined when no secret is configured. */
  credentials?: CredentialProbe | null;
  /** True when AI is configured (shows the AI usage link). */
  aiEnabled?: boolean;
  /** Whether `options.testing` is set; false shows the hosting-only notice. */
  testing?: boolean;
  /** Snapshots hidden because `testing` is off (only meaningful when it is). */
  hiddenSnapshots?: number;
  /** Detected host budget and effective capture concurrency; null when capture runs elsewhere. */
  capture?: CaptureHostSummary | null;
  /** The browsers the capture runner offers (ADR 0007); omitted without a runner list. */
  targets?: readonly RunnerTarget[] | undefined;
  /** Targets that failed to launch or connect since they last rendered; absent when none. */
  unreachable?: ReadonlyMap<string, UnreachableView> | undefined;
  /** The public origin and where it came from; omitted when the store has no resolver. */
  publicOrigin?: PublicOriginView | undefined;
  /** Notifiers are wired but no public origin resolves, so nothing is sent (ADR 0014, decision 11). */
  notificationsPaused?: boolean | undefined;
  /** The database withheld build retention at boot (a baseline's source build cannot be pinned). */
  retentionPause?: RetentionPause | undefined;
  /** Projects whose default-branch builds count without the git host's confirmation. */
  unverifiedDefault?: readonly UnverifiedDefaultProject[] | undefined;
  /** Projects whose baselines recently migrated to a new capture environment (ADR 0038). */
  migrations?: readonly MigratedProject[] | undefined;
  /** Integrations and whether projects are offered them (issue #1126); omitted when none is known. */
  integrations?: IntegrationsView | undefined;
  /** Per-project git channels not yet moved, and the release they stop in (ADR 0054, decision 8). */
  gitChannels?: { count: number; release: string } | undefined;
  /** Queue totals for the Overview tile (counts only); absent with testing off. */
  jobs?: { queued: number; oldestAgeSecs: number | null; warn: boolean } | undefined;
  /** The Overview Storage tile's figures. */
  storage?: { bytes: number; projects: number; biggest: string | null; measured: boolean };
  /** Failed deliveries in the last 24 hours, for the Overview tile. */
  deliveries?: { failed24h: number } | undefined;
  /** User and invite counts for the Overview tile (counts only); absent with sign-in off. */
  people?: { users: number; pendingInvites: number; inactive: number } | undefined;
  /** Running and latest published version and the schema state (#1525); absent in older fixtures. */
  version?: VersionView | undefined;
  /** The effective configuration with each value's source (Server tab); absent without a loaded file. */
  configuration?: ServerConfigView | undefined;
}

/** What the deployment has paused and why: notifications (no public URL) and build retention. */
export function PausedNotices(props: {
  data: AdminSystemData;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const { notificationsPaused, retentionPause } = props.data;
  if (!notificationsPaused && !retentionPause) {
    return null;
  }
  // A stack keeps the alerts apart; the page column keeps the last one off the card below.
  return (
    <div>
      <VStack>
        <NotificationsPausedNotice paused={notificationsPaused} />
        <RetentionPausedNotice pause={retentionPause} />
      </VStack>
    </div>
  );
}

function healthTone(state: string): "success" | "info" | "danger" | "neutral" {
  if (state === "ok") {
    return "success";
  }
  if (state === "starting") {
    return "info";
  }
  if (state === "failed" || state === "degraded") {
    return "danger";
  }
  return "neutral";
}

function formatUptime(uptimeSecs: number): string {
  if (uptimeSecs < 60) {
    return `${uptimeSecs}s`;
  }
  const minutes = Math.floor(uptimeSecs / 60);
  if (minutes < 60) {
    return `${minutes}m ${uptimeSecs % 60}s`;
  }
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function formatLatency(latencyMs: number | undefined): string {
  return latencyMs === undefined ? "—" : `${latencyMs} ms`;
}

function formatOptional(value: string | number | null | undefined): string {
  if (value === undefined || value === null || value === "") {
    return "—";
  }
  return String(value);
}

/** One adapter row: identity, version, live probe state, latency, detail. */
function AdapterRow(props: {
  adapter: HealthReport["adapters"][number];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { adapter } = props;
  return (
    <tr key={`${adapter.category}/${adapter.kind}/${adapter.name}`}>
      <td>
        <strong>{adapter.name}</strong>
        {adapter.description ? <Meta as="div">{adapter.description}</Meta> : null}
        {adapter.hasLifecycle ? null : <Meta as="div">No lifecycle hooks</Meta>}
      </td>
      <td>
        <Meta as="span">{adapter.category}</Meta>
      </td>
      <td>
        <Meta as="span" mono>
          {adapter.kind}
        </Meta>
      </td>
      <td>
        <Meta as="span" mono>
          {adapter.version || <Absent />}
        </Meta>
      </td>
      <td>
        <Badge tone={healthTone(adapter.state)} icon>
          {statusLabel(adapter.state)}
        </Badge>
      </td>
      <td class="nowrap">
        <Meta as="span">{formatLatency(adapter.latencyMs)}</Meta>
      </td>
      <td>
        <Meta as="span">{adapter.detail ?? <Absent />}</Meta>
      </td>
    </tr>
  );
}

interface AdapterTableProps {
  report: HealthReport;
}

/** Adapter inventory with live health states. */
function AdapterTable(props: AdapterTableProps): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { report } = props;
  if (report.adapters.length === 0) {
    return <EmptyState description="No adapters wired." />;
  }
  return (
    <Table label="Adapters">
      <table>
        <thead>
          <tr>
            <th>Adapter</th>
            <th>Category</th>
            <th>Kind</th>
            <th>Version</th>
            <th>Health</th>
            <th>Latency</th>
            <th>Detail</th>
          </tr>
        </thead>
        <tbody>
          {report.adapters.map((adapter) => (
            <AdapterRow
              key={`${adapter.category}/${adapter.kind}/${adapter.name}`}
              adapter={adapter}
            />
          ))}
        </tbody>
      </table>
    </Table>
  );
}

/** Detected hardware and the capture concurrency it yields (auto unless configured). */
function CaptureSizing(props: {
  capture: CaptureHostSummary;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { cpus, memoryMb, builds, pages } = props.capture;
  return (
    <Meta>
      Capture host {cpus} CPU · {memoryMb} MB · builds at once {builds.value}
      {builds.auto ? " (auto)" : " (configured)"} · pages per build {pages.start}–{pages.max} (auto,
      adapts to load unless the runner pins it)
    </Meta>
  );
}

interface ServerFactsProps {
  data: AdminSystemData;
}

/** Non-secret server facts (never secret, admin token, or credentials). */
function ServerFacts(props: ServerFactsProps): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { report, authEnabled, config, authMethods } = props.data;
  return (
    <Card>
      <SectionTitle>Server</SectionTitle>
      <StatGroup>
        <Stat label="Status" value={statusLabel(report.status)} />
        <Stat label="Uptime" value={formatUptime(report.uptimeSecs)} />
        <Stat label="Version" value={report.version} />
      </StatGroup>
      <Meta>
        Auth {authEnabled ? "enabled" : "disabled — all operations permitted"} · Purge TTL{" "}
        {valueWithUnit(config.purgeTtlDays, "days")} · Branch TTL{" "}
        {config.branchTtlDays === null ? "disabled" : valueWithUnit(config.branchTtlDays, "days")}
      </Meta>
      {authMethods && authMethods.length > 0 ? (
        <HStack>
          {authMethods.map((method) => (
            <Badge key={method}>{statusLabel(method)}</Badge>
          ))}
        </HStack>
      ) : null}
      <Meta>
        Scratch dir {formatOptional(config.scratchDir)} · Published domain{" "}
        {formatOptional(storybookHostingOf(config)?.baseDomain)} · Max upload{" "}
        {valueWithUnit(config.maxUploadBytes, "bytes")}
      </Meta>
    </Card>
  );
}

/** Credential encryption state with the admin-only re-encrypt action. */
function CredentialsCard(props: {
  probe: CredentialProbe;
  config: ShelfConfig;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { probe, config } = props;
  const rotating = Boolean(config.previousSecret);
  return (
    <Card>
      <SectionTitle>Stored credentials</SectionTitle>
      <Meta>
        Webhook secrets, git tokens and notification secrets are encrypted with the server secret.
      </Meta>
      <StatGroup>
        <Stat label="Current secret" value={String(probe.current)} />
        <Stat label="Previous secret" value={String(probe.previous)} />
        <Stat label="Unreadable" value={String(probe.unreadable.length)} />
      </StatGroup>
      {probe.unreadable.length > 0 ? (
        <Alert tone="danger" title="Some credentials cannot be decrypted">
          No configured secret matches {probe.unreadable.length} stored credential(s) (
          {[...new Set(probe.unreadable.map((row) => row.source))].join(", ")}). Check that
          SHELF_SECRET and SHELF_SECRET_PREVIOUS are correct, or recreate them.
        </Alert>
      ) : null}
      {rotating && probe.previous > 0 ? (
        <form
          method="post"
          action={urls.adminCredentialsReencrypt()}
          hx-post={urls.adminCredentialsReencrypt()}
          hx-target="body"
        >
          {csrfField()}
          <Button type="submit" variant="secondary" size="sm">
            Re-encrypt with current secret
          </Button>
        </form>
      ) : (
        <Meta>
          {rotating
            ? "All credentials use the current secret. Remove SHELF_SECRET_PREVIOUS."
            : "To rotate, set SHELF_SECRET to the new value and SHELF_SECRET_PREVIOUS to the old one."}
        </Meta>
      )}
    </Card>
  );
}

/** Notice that `testing` is off, so a misconfigured instance in a fleet is visible (ADR 0006). */
function HostingOnlyNotice(props: {
  hiddenSnapshots: number;
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { hiddenSnapshots } = props;
  return (
    <div>
      <Alert tone="info" title="Testing is off: Storybook hosting only">
        This instance publishes and serves Storybooks, but does not capture, compare or keep
        baselines, and no testing status is posted. Set the <code>testing</code> option to turn
        testing on.
        {hiddenSnapshots > 0
          ? ` ${hiddenSnapshots} existing snapshot(s) are hidden, not deleted, and reappear when testing is turned on.`
          : ""}
      </Alert>
    </div>
  );
}

/** Hosting-only mode, or what testing projects need the admin to know (ADR 0009, ADR 0038). */
export function TestingNotice(props: {
  data: AdminSystemData;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const { data } = props;
  if (data.testing === false) {
    return <HostingOnlyNotice hiddenSnapshots={data.hiddenSnapshots ?? 0} />;
  }
  if ((data.unverifiedDefault?.length ?? 0) + (data.migrations?.length ?? 0) === 0) {
    return null;
  }
  // A stack keeps the alerts apart; the page column keeps the last one off the card below.
  return (
    <div>
      <VStack>
        <UnverifiedDefaultNotice projects={data.unverifiedDefault} />
        <EnvironmentMigrationsNotice projects={data.migrations} />
      </VStack>
    </div>
  );
}

/** The public origin, when the instance has a resolver for it. */
function OriginSection(props: {
  origin: PublicOriginView | undefined;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  return props.origin ? (
    <div>
      <PublicOriginCard origin={props.origin} />
    </div>
  ) : null;
}

function RuntimeSection(props: {
  rows: HealthReport["statuses"];
}): HtmlEscapedString | Promise<HtmlEscapedString> {
  return <RuntimeStatusCard rows={props.rows} />;
}

/** System → Server: the facts, public origin, runtime, credentials and adapters. */
export function renderAdminServerPage(data: AdminSystemData, allSettings = false): RenderedContent {
  const { report, config, credentials } = data;
  return renderAdminPage(
    "server",
    <VStack gap="lg">
      <ServerFacts data={data} />
      {data.version ? <VersionCard version={data.version} /> : null}
      <OriginSection origin={data.publicOrigin} />
      <RuntimeSection rows={report.statuses} />
      {data.configuration ? (
        <div>
          <ConfigurationCard config={data.configuration} all={allSettings} />
        </div>
      ) : null}
      {credentials ? (
        <div>
          <CredentialsCard probe={credentials} config={config} />
        </div>
      ) : null}
      <div>
        <Card>
          <SectionTitle>Adapters</SectionTitle>
          <Meta>
            Live probe per adapter (2s timeout, parallel). Setup failures surface as failed rows;
            adapters without lifecycle hooks report their wired state.
          </Meta>
          <AdapterTable report={report} />
        </Card>
      </div>
    </VStack>,
  );
}

/** System → Capture (a `testing` section): the host's sizing and the browsers it offers (ADR 0007). */
export function renderAdminCapturePage(data: AdminSystemData): RenderedContent {
  const { capture, targets, unreachable } = data;
  const hasTargets = (targets?.length ?? 0) > 0 || (unreachable?.size ?? 0) > 0;
  return renderAdminPage(
    "capture",
    <VStack gap="lg">
      {capture ? (
        <Card>
          <SectionTitle>Capture host</SectionTitle>
          <CaptureSizing capture={capture} />
        </Card>
      ) : null}
      {hasTargets ? (
        <div>
          <CaptureTargetsCard targets={targets ?? []} unreachable={unreachable} />
        </div>
      ) : null}
      {capture || hasTargets ? null : (
        <EmptyState
          title="Nothing to size here"
          description="Capture runs on another host, and the runner publishes no list of browsers."
        />
      )}
    </VStack>,
  );
}
