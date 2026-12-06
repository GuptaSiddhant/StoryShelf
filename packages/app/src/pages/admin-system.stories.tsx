// oxlint-disable typescript/promise-function-async -- story factories return Hono JSX (a Promise<HtmlEscapedString>)
import type { Meta } from "@storybook/html-vite";
import { pageStory } from "../../.storybook/page.tsx";
import {
  adminData,
  configurationView,
  integrationStatuses,
  report,
  versionViews,
  withDependencies,
} from "../stories-fixtures/admin-system.ts";
import { renderAdminServerPage } from "./admin-system.tsx";

const meta: Meta = { title: "Pages/Admin/Server" };
export default meta;

export const Healthy = pageStory(() => renderAdminServerPage(adminData()));

export const UnsetLimits = pageStory(() =>
  renderAdminServerPage(
    adminData({
      config: {
        purgeTtlDays: undefined,
        branchTtlDays: undefined,
        publishedBaseDomain: undefined,
        maxUploadBytes: undefined,
      },
    }),
  ),
);

export const Degraded = pageStory(() =>
  renderAdminServerPage(adminData({ report: report("degraded", true) })),
);

export const Starting = pageStory(() =>
  renderAdminServerPage(adminData({ report: report("starting") })),
);

export const IntegrationsAllAvailable = pageStory(() =>
  renderAdminServerPage(
    adminData({
      integrations: {
        statuses: integrationStatuses.map((status) => ({
          group: status.group,
          kind: status.kind,
          name: status.name,
          state: "available",
        })),
        channels: [],
      },
    }),
  ),
);

export const DependenciesHealthy = pageStory(() =>
  renderAdminServerPage(adminData({ report: withDependencies("ok") })),
);

export const DependencyFailing = pageStory(() =>
  renderAdminServerPage(adminData({ report: withDependencies("failed") })),
);

export const RuntimeNeedsAttention = pageStory(() =>
  renderAdminServerPage(
    adminData({
      report: {
        ...report("ok"),
        statuses: [
          {
            id: "telemetry",
            label: "Telemetry export",
            value: "on",
            tone: "ok",
            detail: "exporting to https://otel.example.com",
          },
          {
            id: "image-engine",
            label: "Image engine",
            value: "pngjs",
            tone: "ok",
            detail: "diffs run on the main thread",
          },
          {
            id: "public-origin",
            label: "Public origin",
            value: "not confirmed",
            tone: "warn",
            detail: "none configured, none reported; notifications and links are not sent",
          },
          {
            id: "hosting",
            label: "Storybook hosting",
            value: "subdomain",
            tone: "ok",
            detail: "content host *.shelf.example.com",
          },
        ],
      },
    }),
  ),
);

export const UpToDate = pageStory(() =>
  renderAdminServerPage(adminData({ version: versionViews.current })),
);

export const PatchBehind = pageStory(() =>
  renderAdminServerPage(adminData({ version: versionViews.patchBehind })),
);

export const MinorsBehind = pageStory(() =>
  renderAdminServerPage(adminData({ version: versionViews.minorsBehind })),
);

export const UpdateCheckOff = pageStory(() =>
  renderAdminServerPage(adminData({ version: versionViews.lookupOff })),
);

export const LatestUnknownSchemaNewer = pageStory(() =>
  renderAdminServerPage(adminData({ version: versionViews.lookupFailed })),
);

export const ConfigurationTop = pageStory(() =>
  renderAdminServerPage(adminData({ configuration: configurationView() })),
);

export const ConfigurationAllSettings = pageStory(() =>
  renderAdminServerPage(adminData({ configuration: configurationView(false) }), true),
);

export const ConfigurationNoFile = pageStory(() =>
  renderAdminServerPage(adminData({ configuration: { ...configurationView(), location: null } })),
);
