import { createUrlBuilder } from "@storyshelf/core/urls";
import type { HtmlEscapedString } from "hono/utils/html";
import type { RenderedContent } from "../shell/document.tsx";
import { Alert, StatTile, VStack, statusLabel } from "../ui/components.tsx";
import { GitChannelsWarning } from "./admin-git-channels.tsx";
import { ageLabel } from "./admin-jobs.tsx";
import { renderAdminPage } from "./admin-layout.tsx";
import { UpgradeAlert, upgradeAvailable } from "./admin-system-version.tsx";
import { PausedNotices, TestingNotice, type AdminSystemData } from "./admin-system.tsx";
import { adminHref, type AdminSection } from "./admin-tabs.ts";
import { formatBytes } from "./insights-model.ts";

const urls = createUrlBuilder("/");

/** One tile of the overview: an area, its standing, one number and a link to the section. */
interface OverviewTile {
  section: AdminSection;
  title: string;
  status?: { label: string; tone: "success" | "warning" | "danger" | "neutral" };
  stat: { label: string; value: string };
  linkLabel: string;
}

function uptimeLabel(secs: number): string {
  if (secs < 3600) {
    return `${Math.floor(secs / 60)}m`;
  }
  return secs < 86_400 ? `${Math.floor(secs / 3600)}h` : `${Math.floor(secs / 86_400)}d`;
}

function serverTile(data: AdminSystemData): OverviewTile {
  const { report } = data;
  const failing = report.adapters.filter((adapter) => adapter.state === "failed").length;
  return {
    section: "server",
    title: "Server",
    status: {
      label: statusLabel(report.status),
      tone: report.status === "ok" ? "success" : "danger",
    },
    stat: { label: "Up", value: `${uptimeLabel(report.uptimeSecs)}, ${failing} failing` },
    linkLabel: "Open Server",
  };
}

function captureTile(data: AdminSystemData): OverviewTile {
  const { capture, targets } = data;
  return {
    section: "capture",
    title: "Capture",
    stat: {
      label: "Builds at once",
      value: capture ? String(capture.builds.value) : "elsewhere",
    },
    ...(targets
      ? { status: { label: `${targets.length} browsers`, tone: "neutral" as const } }
      : {}),
    linkLabel: "Open Capture",
  };
}

function jobsTile(jobs: NonNullable<AdminSystemData["jobs"]>): OverviewTile {
  return {
    section: "jobs",
    title: "Jobs",
    ...(jobs.warn ? { status: { label: "Needs attention", tone: "warning" as const } } : {}),
    stat: {
      label: "Queued",
      value:
        jobs.oldestAgeSecs === null
          ? String(jobs.queued)
          : `${jobs.queued}, oldest ${ageLabel(jobs.oldestAgeSecs)}`,
    },
    linkLabel: "Open Jobs",
  };
}

function deliveriesTile(failed: number): OverviewTile {
  return {
    section: "deliveries",
    title: "Deliveries",
    ...(failed > 0 ? { status: { label: "Needs attention", tone: "warning" as const } } : {}),
    stat: { label: "Failed (24 h)", value: String(failed) },
    linkLabel: "Open Deliveries",
  };
}

function gitTile(data: AdminSystemData): OverviewTile {
  const moving = data.gitChannels?.count ?? 0;
  return {
    section: "git",
    title: "Git",
    ...(moving > 0 ? { status: { label: "Needs a move", tone: "warning" as const } } : {}),
    stat: { label: "Channels to move", value: String(moving) },
    linkLabel: "Open Git",
  };
}

function storageTile(storage: NonNullable<AdminSystemData["storage"]>): OverviewTile {
  return {
    section: "storage",
    title: "Storage",
    stat: {
      label: "Published",
      value: storage.measured
        ? `${formatBytes(storage.bytes)}, ${storage.projects} project(s)${storage.biggest === null ? "" : `, biggest ${storage.biggest}`}`
        : `not measured, ${storage.projects} project(s)`,
    },
    linkLabel: "Open Storage",
  };
}

function peopleTile(people: NonNullable<AdminSystemData["people"]>): OverviewTile {
  return {
    section: "people",
    title: "People",
    ...(people.inactive > 0
      ? { status: { label: `${people.inactive} idle 90 days`, tone: "neutral" as const } }
      : {}),
    stat: { label: "Users", value: `${people.users}, ${people.pendingInvites} invited` },
    linkLabel: "Open People",
  };
}

/** The tiles that exist whenever their figures were loaded: Storage, then People (sign-in on). */
function dataTiles(data: AdminSystemData): OverviewTile[] {
  return [
    ...(data.storage ? [storageTile(data.storage)] : []),
    ...(data.people ? [peopleTile(data.people)] : []),
  ];
}

/** The tiles the overview offers, one entry per section (later areas add theirs here). */
function tilesOf(data: AdminSystemData): OverviewTile[] {
  const tiles = [serverTile(data), deliveriesTile(data.deliveries?.failed24h ?? 0), gitTile(data)];
  if (data.testing !== false) {
    tiles.splice(1, 0, captureTile(data));
    if (data.jobs) {
      tiles.splice(2, 0, jobsTile(data.jobs));
    }
  }
  tiles.push(...dataTiles(data));
  if (data.testing !== false && data.aiEnabled) {
    tiles.push({
      section: "ai",
      title: "AI usage",
      status: { label: "On", tone: "success" },
      stat: { label: "Profile", value: "configured" },
      linkLabel: "Open AI usage",
    });
  }
  return tiles;
}

/** Alerts collected from every section: unreadable credentials and channels not delivered to. */
function OverviewAlerts(props: {
  data: AdminSystemData;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const { data } = props;
  const unreadable = data.credentials?.unreadable.length ?? 0;
  const undelivered = data.integrations?.channels.length ?? 0;
  const originUnconfirmed = data.publicOrigin?.resolved === null;
  const release = data.version?.release;
  if (unreadable === 0 && undelivered === 0 && !originUnconfirmed && !upgradeAvailable(release)) {
    return null;
  }
  return (
    <VStack>
      {upgradeAvailable(release) ? <UpgradeAlert release={release} /> : null}
      {originUnconfirmed ? (
        <Alert tone="warning" title="The public origin is not confirmed">
          Links in emails, commit statuses and signed Storybook URLs are not sent until it is. See{" "}
          <a href={urls.admin("server")}>Server</a>.
        </Alert>
      ) : null}
      {unreadable > 0 ? (
        <Alert tone="danger" title="Some credentials cannot be decrypted">
          {unreadable} stored credential(s) match no configured secret. See{" "}
          <a href={urls.admin("server")}>Server</a>.
        </Alert>
      ) : null}
      {undelivered > 0 ? (
        <Alert tone="warning" title="Some channels are not delivered to">
          {undelivered} stored channel(s) belong to a kind this server does not offer. See{" "}
          <a href={`${urls.admin("deliveries")}#integrations`}>Deliveries › Integrations</a>.
        </Alert>
      ) : null}
    </VStack>
  );
}

/** System → Overview: alerts from every section, then one tile per area. */
export function renderAdminOverviewPage(data: AdminSystemData): RenderedContent {
  return renderAdminPage(
    "overview",
    <VStack gap="lg">
      <PausedNotices data={data} />
      {data.gitChannels && data.gitChannels.count > 0 ? (
        <div>
          <GitChannelsWarning {...data.gitChannels} href={urls.admin("git")} />
        </div>
      ) : null}
      <TestingNotice data={data} />
      <OverviewAlerts data={data} />
      {tilesOf(data).map((tile) => (
        <StatTile
          key={tile.section}
          title={tile.title}
          status={tile.status}
          stat={tile.stat}
          href={adminHref(tile.section)}
          linkLabel={tile.linkLabel}
        />
      ))}
    </VStack>,
  );
}
