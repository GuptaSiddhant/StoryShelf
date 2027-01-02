// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { pageStory } from "../../.storybook/page.tsx";
import { adminData, integrationStatuses, versionViews } from "../stories-fixtures/admin-system.ts";
import { renderAdminOverviewPage } from "./admin-overview.tsx";

const meta: Meta = { title: "Pages/Admin/Overview" };
export default meta;

export const Healthy = pageStory(() => renderAdminOverviewPage(adminData()));

export const HostingOnly = pageStory(
  () => renderAdminOverviewPage(adminData({ testing: false, hiddenSnapshots: 128 })),
  { store: { testing: false } },
);

export const RetentionPaused = pageStory(() =>
  renderAdminOverviewPage(
    adminData({
      retentionPause: { baselineId: "01JBASELINE", buildId: "01JSOURCE", problem: "tombstoned" },
    }),
  ),
);

export const RetentionPausedOtherProject = pageStory(() =>
  renderAdminOverviewPage(
    adminData({
      retentionPause: { baselineId: "01JBASELINE", buildId: "01JSOURCE", problem: "other-project" },
    }),
  ),
);

export const RetentionAndNotificationsPaused = pageStory(() =>
  renderAdminOverviewPage(
    adminData({
      notificationsPaused: true,
      retentionPause: { baselineId: "01JBASELINE", buildId: "01JSOURCE", problem: "tombstoned" },
    }),
  ),
);

export const UnverifiedDefaultBranch = pageStory(() =>
  renderAdminOverviewPage(
    adminData({
      unverifiedDefault: [
        { name: "Design system", slug: "design-system" },
        { name: "Web app", slug: "web-app" },
      ],
    }),
  ),
);

export const EnvironmentMigrations = pageStory(() =>
  renderAdminOverviewPage(
    adminData({
      migrations: [
        { name: "Design system", slug: "design-system", snapshots: 212, latestBuildId: "01JB1" },
        { name: "Web app", slug: "web-app", snapshots: 1, latestBuildId: "01JB2" },
      ],
    }),
  ),
);

export const IntegrationsTurnedOffChannels = pageStory(() =>
  renderAdminOverviewPage(
    adminData({
      integrations: {
        statuses: integrationStatuses,
        channels: [
          {
            id: "01JD000000000000000000CHN010",
            provider: "email",
            providerName: "Email",
            project: { name: "Design System", href: "/projects/design-system/settings/review" },
            reason:
              "Email has no transport: set SHELF_SMTP_HOST and SHELF_SMTP_FROM or configure a sender",
          },
          {
            id: "01JD000000000000000000CHN011",
            provider: "teams-workflow",
            providerName: "Microsoft Teams",
            project: null,
            reason: "Turned off by the operator",
          },
        ],
      },
    }),
  ),
);

export const OriginNotConfirmed = pageStory(() =>
  renderAdminOverviewPage(
    adminData({ publicOrigin: { resolved: null, stored: null, learns: true } }),
  ),
);

export const JobsNeedAttention = pageStory(() =>
  renderAdminOverviewPage(adminData({ jobs: { queued: 14, oldestAgeSecs: 5400, warn: true } })),
);

export const UpgradeAvailable = pageStory(() =>
  renderAdminOverviewPage(adminData({ version: versionViews.minorsBehind })),
);

export const PatchBehindNoAlert = pageStory(() =>
  renderAdminOverviewPage(adminData({ version: versionViews.patchBehind })),
);
