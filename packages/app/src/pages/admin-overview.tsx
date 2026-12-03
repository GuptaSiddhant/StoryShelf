import type { HtmlEscapedString } from "hono/utils/html";
import type { RenderedContent } from "../shell/document.tsx";
import {
  Alert,
  Badge,
  Button,
  Card,
  HStack,
  SectionTitle,
  Stat,
  VStack,
  statusLabel,
} from "../ui/components.tsx";
import { GitChannelsWarning } from "./admin-git-channels.tsx";
import { renderAdminPage } from "./admin-layout.tsx";
import { PausedNotices, TestingNotice, type AdminSystemData } from "./admin-system.tsx";
import { adminHref, type AdminSection } from "./admin-tabs.ts";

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

/** The tiles the overview offers, one entry per section (later areas add theirs here). */
function tilesOf(data: AdminSystemData): OverviewTile[] {
  const tiles = [serverTile(data), gitTile(data)];
  if (data.testing !== false) {
    tiles.splice(1, 0, captureTile(data));
  }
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

function Tile(props: { tile: OverviewTile }): HtmlEscapedString | Promise<HtmlEscapedString> {
  const { tile } = props;
  return (
    <Card>
      <HStack justify="between">
        <SectionTitle>{tile.title}</SectionTitle>
        {tile.status ? <Badge tone={tile.status.tone}>{tile.status.label}</Badge> : null}
      </HStack>
      <Stat label={tile.stat.label} value={tile.stat.value} />
      <div>
        <Button variant="secondary" size="sm" href={adminHref(tile.section)}>
          {tile.linkLabel}
        </Button>
      </div>
    </Card>
  );
}

/** Alerts collected from every section: unreadable credentials and channels not delivered to. */
function OverviewAlerts(props: {
  data: AdminSystemData;
}): HtmlEscapedString | Promise<HtmlEscapedString> | null {
  const { data } = props;
  const unreadable = data.credentials?.unreadable.length ?? 0;
  const undelivered = data.integrations?.channels.length ?? 0;
  if (unreadable === 0 && undelivered === 0) {
    return null;
  }
  return (
    <VStack>
      {unreadable > 0 ? (
        <Alert tone="danger" title="Some credentials cannot be decrypted">
          {unreadable} stored credential(s) match no configured secret. See{" "}
          <a href="/admin/server">Server</a>.
        </Alert>
      ) : null}
      {undelivered > 0 ? (
        <Alert tone="warning" title="Some channels are not delivered to">
          {undelivered} stored channel(s) belong to a kind this server does not offer. See{" "}
          <a href="/admin/server#integrations">Server › Integrations</a>.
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
          <GitChannelsWarning {...data.gitChannels} href="/admin/git" />
        </div>
      ) : null}
      <TestingNotice data={data} />
      <OverviewAlerts data={data} />
      {tilesOf(data).map((tile) => (
        <Tile key={tile.section} tile={tile} />
      ))}
    </VStack>,
  );
}
