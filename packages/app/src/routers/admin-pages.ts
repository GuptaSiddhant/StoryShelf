/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
import {
  decideMigration,
  readSchemaRelease,
  type DatabaseAdapter,
} from "@storyshelf/core/adapter/database";
import type { AdapterSetupResult, AdapterSetupSources } from "@storyshelf/core/adapter/setup";
import type { Auth } from "@storyshelf/core/auth";
import {
  type CredentialProbe,
  GIT_CHANNELS_STOP_RELEASE,
  NotificationChannelModel,
  ProjectModel,
  UserDirectoryModel,
  recentMigrations,
} from "@storyshelf/core/models";
import { Retention } from "@storyshelf/core/retention";
import { createUrlBuilder } from "@storyshelf/core/urls";
import { createReleaseWatch, describeCaptureHost, type ReleaseWatch } from "@storyshelf/core/utils";
import {
  adminDeliveriesView,
  DELIVERIES_PAGE_SIZE,
  deliveriesSummary,
} from "../admin-deliveries-data.ts";
import { adminJobsView, EXHAUSTED_PAGE_SIZE, jobsSummary } from "../admin-jobs-data.ts";
import { adminPeopleView, peopleFilter, peoplePage } from "../admin-people-data.ts";
import { adminStorageView, PROJECTS_PAGE_SIZE, storageSummary } from "../admin-storage-data.ts";
import type { ShelfRouter } from "../app-types.ts";
import { loadCredentialProbe, reencryptWithCurrent } from "../credentials.ts";
import { gitChannelCount } from "../git-channels-admin.ts";
import { countHiddenSnapshots } from "../hidden-data.ts";
import { insightDepsFromStore } from "../insights/deps.ts";
import { buildUsageReport } from "../insights/usage-report.ts";
import { offeredKinds, unofferedIntegrations, unofferedReason } from "../integrations.ts";
import { pausedBannerShown } from "../notifications-pause.ts";
import { renderAdminAiPage } from "../pages/admin-ai.tsx";
import { renderAdminDeliveriesPage } from "../pages/admin-deliveries.tsx";
import { renderAdminJobsPage } from "../pages/admin-jobs.tsx";
import { renderAdminOverviewPage } from "../pages/admin-overview.tsx";
import { renderAdminPeoplePage } from "../pages/admin-people.tsx";
import type { ServerConfigView } from "../pages/admin-server-config.tsx";
import { renderAdminStoragePage } from "../pages/admin-storage.tsx";
import type { IntegrationsView } from "../pages/admin-system-integrations.tsx";
import type { VersionView } from "../pages/admin-system-version.tsx";
import {
  renderAdminCapturePage,
  renderAdminServerPage,
  type AdminSystemData,
} from "../pages/admin-system.tsx";
import type { RenderedContent } from "../shell/document.tsx";
import { getStore } from "../store.ts";
import { runnerTargets, unreachableTargets } from "../targets.ts";
import { registerAdminDefaultsPage } from "./admin-defaults-page.ts";
import { aiOffEntry } from "./ai-off-entry.ts";
import { flash } from "./flash.ts";
import { collectHealthReport } from "./health-report.ts";
import { collectStatusRows } from "./health-status.ts";
import { requireSiteAdmin } from "./helpers.ts";
import { hxRedirect } from "./htmx.ts";

/** Dependencies for the admin System page (same probing inputs as deep health). */
export interface AdminPageDeps {
  sources: AdapterSetupSources;
  getSettled: () => AdapterSetupResult | null;
  bootTimeMs: number;
  version: string;
  serverConfig?: ServerConfigView | undefined;
}

/** The full report with the admin-only status rows. */
async function adminReport(
  deps: AdminPageDeps,
  credentials: CredentialProbe | null,
): ReturnType<typeof collectHealthReport> {
  const { config, publicOrigin, runner } = getStore();
  const report = await collectHealthReport(
    deps.sources,
    deps.getSettled(),
    deps.bootTimeMs,
    deps.version,
    credentials,
    await collectStatusRows({ env: process.env, config, publicOrigin, images: runner?.images }),
  );
  return deps.sources.ai === undefined
    ? { ...report, adapters: [...report.adapters, aiOffEntry()] }
    : report;
}

/** The one cached latest-release lookup of this process; it is on unless `config.updateCheck` is false. */
const RELEASES: ReleaseWatch = createReleaseWatch({
  enabled: () => getStore().config.updateCheck !== false,
});

/** The running version, the cached latest-release lookup and the schema the database records. */
async function versionView(
  running: string,
  releases: ReleaseWatch,
  db: DatabaseAdapter,
): Promise<VersionView> {
  const recorded = await readSchemaRelease(db);
  return {
    running,
    release: await releases.status(running),
    schema: { recorded, decision: decideMigration(running, recorded) },
  };
}

/** The Server tab, with the Configuration card when the app was given its loaded config file. */
function serverPage(data: AdminSystemData, deps: AdminPageDeps, all: boolean): RenderedContent {
  const configuration = deps.serverConfig;
  return renderAdminServerPage(
    configuration === undefined ? data : { ...data, configuration },
    all,
  );
}

/** What every System section reads: the health report, the safe config and the capture view. */
async function systemData(deps: AdminPageDeps, auth?: Auth): Promise<AdminSystemData> {
  const { authEnabled, config, db, capturesHere, captureConcurrency, leaseSeconds, testing } =
    getStore();
  const credentials = await loadCredentialProbe(db, config);
  const report = await adminReport(deps, credentials);
  const authMethods = auth?.loginMethods().map((method) => method.label);
  return {
    report,
    authEnabled,
    config,
    authMethods,
    credentials,
    aiEnabled: getStore().ai !== undefined,
    testing,
    ...(await projectFacts(db, testing)),
    ...(await captureView()),
    // Only a host that runs capture jobs (one with `testing`) is sized here.
    capture: capturesHere === true ? describeCaptureHost(captureConcurrency) : null,
    gitChannels: { count: await gitChannelCount(), release: GIT_CHANNELS_STOP_RELEASE },
    jobs: testing ? await jobsSummary(db, new Date(), leaseSeconds) : undefined,
    storage: await storageSummary(db),
    deliveries: await deliveriesSummary(db, new Date()),
    version: await versionView(deps.version, RELEASES, db),
    people: authEnabled ? await new UserDirectoryModel(db).counts(new Date()) : undefined,
  };
}

/** Register the site-admin System sections: Overview, Server, Capture, Git (own router) and AI usage. */
export function registerAdminPages(app: ShelfRouter, deps: AdminPageDeps, auth?: Auth): void {
  app.get("/admin", async (c) => {
    requireSiteAdmin(c);
    const data = await systemData(deps, auth);
    c.header("Cache-Control", "no-store");
    return c.html(renderAdminOverviewPage(data));
  });

  app.get("/admin/server", async (c) => {
    requireSiteAdmin(c);
    const data = await systemData(deps, auth);
    c.header("Cache-Control", "no-store");
    return c.html(serverPage(data, deps, c.req.query("all") === "1"));
  });

  app.get("/admin/capture", async (c) => {
    requireSiteAdmin(c);
    const data = await systemData(deps, auth);
    c.header("Cache-Control", "no-store");
    return c.html(renderAdminCapturePage(data));
  });

  registerJobsPage(app);
  registerStoragePage(app);
  registerDeliveriesPage(app);
  registerPeoplePage(app, auth);

  app.get("/admin/ai", async (c) => {
    requireSiteAdmin(c);
    const aiDeps = insightDepsFromStore();
    if (!aiDeps) {
      return c.notFound();
    }
    c.header("Cache-Control", "no-store");
    return c.html(renderAdminAiPage(await buildUsageReport(aiDeps)));
  });

  registerAdminDefaultsPage(app);

  app.post("/admin/credentials/reencrypt", async (c) => {
    requireSiteAdmin(c);
    const { db, config } = getStore();
    if (!config.previousSecret) {
      flash(c, "No previous secret is configured", "warning");
      return hxRedirect(c, "/admin");
    }
    const result = await reencryptWithCurrent(db, config);
    flash(c, reencryptMessage(result), result.failed > 0 ? "warning" : "success");
    return hxRedirect(c, "/admin");
  });
}

/** `GET /admin/jobs`: no `page` shows the top of the list, `?page=N` pages through all of it. */
function registerJobsPage(app: ShelfRouter): void {
  app.get("/admin/jobs", async (c) => {
    requireSiteAdmin(c);
    const { db, config, leaseSeconds } = getStore();
    const page = jobsPage(c.req.query("page"));
    if (page === "invalid") {
      return c.json({ error: "page must be a whole number of 1 or more" }, 400);
    }
    c.header("Cache-Control", "no-store");
    return c.html(
      renderAdminJobsPage(
        await adminJobsView(db, new Date(), page, {
          publishedBaseDomain: config.publishedBaseDomain,
          leaseSeconds,
        }),
      ),
    );
  });
}

/** `GET /admin/deliveries`: no `page` shows the top of the list, `?page=N` pages through all of it. */
function registerDeliveriesPage(app: ShelfRouter): void {
  app.get("/admin/deliveries", async (c) => {
    requireSiteAdmin(c);
    const { db } = getStore();
    const page = jobsPage(c.req.query("page"), DELIVERIES_PAGE_SIZE);
    if (page === "invalid") {
      return c.json({ error: "page must be a whole number of 1 or more" }, 400);
    }
    const integrations = await integrationsView(db);
    const names = new Map(integrations.statuses.map((status) => [status.kind, status.name]));
    c.header("Cache-Control", "no-store");
    return c.html(
      renderAdminDeliveriesPage({
        failed: await adminDeliveriesView(db, new Date(), page, names),
        integrations,
      }),
    );
  });
}

/** `GET /admin/people`: users and open invites; read-only, answers 404 while sign-in is off. */
function registerPeoplePage(app: ShelfRouter, auth?: Auth): void {
  app.get("/admin/people", async (c) => {
    requireSiteAdmin(c);
    const { db, authEnabled } = getStore();
    if (!authEnabled) {
      return c.notFound();
    }
    const filter = peopleFilter(c.req.query("filter"));
    const page = peoplePage(c.req.query("page"));
    if (filter === null || page === null) {
      return c.json({ error: "filter or page is not valid" }, 400);
    }
    c.header("Cache-Control", "no-store");
    return c.html(
      renderAdminPeoplePage(await adminPeopleView(db, auth, new Date(), { filter, page })),
    );
  });
}

/** The last page whose row offset is still a safe integer, so a Next link never points at a refused page. */
const maxPage = (pageSize: number): number => Math.floor(Number.MAX_SAFE_INTEGER / pageSize);

/** The `page` query of an admin list: absent is the top of the list, else a whole number from 1 up. */
function jobsPage(
  raw: string | undefined,
  pageSize = EXHAUSTED_PAGE_SIZE,
): number | null | "invalid" {
  if (raw === undefined) {
    return null;
  }
  const parsed = Number(raw);
  return /^\d+$/u.test(raw) && parsed >= 1 && parsed <= maxPage(pageSize) ? parsed : "invalid";
}

/** `GET /admin/storage`: no `page` shows the heaviest projects, `?page=N` pages through all of them. */
function registerStoragePage(app: ShelfRouter): void {
  app.get("/admin/storage", async (c) => {
    requireSiteAdmin(c);
    const page = jobsPage(c.req.query("page"), PROJECTS_PAGE_SIZE);
    if (page === "invalid") {
      return c.json({ error: "page must be a whole number of 1 or more" }, 400);
    }
    c.header("Cache-Control", "no-store");
    return c.html(renderAdminStoragePage(await storageView(page)));
  });
}

/** The Storage tab's data: the retention preview reuses the purge's own selection. */
async function storageView(page: number | null): ReturnType<typeof adminStorageView> {
  const { db, config, storage, logger, testing } = getStore();
  const tables = {
    builds: db.tables.builds,
    buildLabels: db.tables.buildLabels,
    baselines: db.tables.baselines,
  };
  const blocked = !db.buildReferenceLifecycle && (testing || db.retentionPause);
  return await adminStorageView(db, new Retention(db, storage, tables, logger), page, {
    purgeTtlDays: config.purgeTtlDays,
    branchTtlDays: config.branchTtlDays,
    unavailable: blocked
      ? "This database cannot yet retain builds safely, so purge is off. See Server."
      : null,
  });
}

function reencryptMessage(result: { reencrypted: number; failed: number }): string {
  const base = `Re-encrypted ${result.reencrypted} credential(s)`;
  return result.failed > 0 ? `${base}; ${result.failed} failed — see server logs` : base;
}

/**
 * Every integration's standing, and the stored channels of a kind the server does not offer: kept,
 * hidden from their project and not delivered to (issue #1126).
 */
async function integrationsView(db: DatabaseAdapter): Promise<IntegrationsView> {
  const names = new Map(
    unofferedIntegrations("notifiers").map((entry) => [entry.kind, entry.name]),
  );
  const rows = await new NotificationChannelModel(db).listOutsideProviders(offeredKinds());
  const projects = rows.length > 0 ? await new ProjectModel(db).list() : [];
  const byId = new Map(projects.map((project) => [project.id, project]));
  const urls = createUrlBuilder("/", getStore().config.publishedBaseDomain);
  const channels = rows.map((row) => {
    const project = row.projectId === null ? undefined : byId.get(row.projectId);
    return {
      id: row.id,
      provider: row.provider,
      providerName: names.get(row.provider) ?? row.provider,
      project: project
        ? { name: project.name, href: urls.settingsTab(project.slug, "review") }
        : null,
      reason: unofferedReason(row.provider) ?? "",
    };
  });
  return { statuses: getStore().integrations ?? [], channels };
}

/** The System page's capture browsers, public origin (ADR 0007) and integrations (#1126). */
async function captureView(): Promise<
  Pick<
    AdminSystemData,
    | "targets"
    | "unreachable"
    | "publicOrigin"
    | "notificationsPaused"
    | "retentionPause"
    | "integrations"
  >
> {
  return {
    integrations: await integrationsView(getStore().db),
    retentionPause: getStore().db.retentionPause,
    targets: await runnerTargets(),
    unreachable: unreachableTargets(),
    publicOrigin: await publicOriginView(),
    notificationsPaused: await pausedBannerShown(getStore()),
  };
}

/** What the System page shows about the public origin: what resolves (confirmed), and what a browser reported. */
async function publicOriginView(): Promise<AdminSystemData["publicOrigin"]> {
  const { publicOrigin, authEnabled } = getStore();
  if (publicOrigin === undefined) {
    return undefined;
  }
  return {
    resolved: await publicOrigin.resolve(),
    stored: await publicOrigin.stored(),
    // Only a deployment with admins can learn an origin from one.
    learns: authEnabled,
  };
}

/** Snapshots hidden by hosting-only mode, or the projects that count default-branch claims unverified. */
async function projectFacts(
  db: DatabaseAdapter,
  testing: boolean | undefined,
): Promise<Pick<AdminSystemData, "hiddenSnapshots" | "unverifiedDefault" | "migrations">> {
  return testing
    ? {
        hiddenSnapshots: 0,
        unverifiedDefault: await unverifiedDefaultProjects(db),
        migrations: await migratedProjects(db),
      }
    : { hiddenSnapshots: await countHiddenSnapshots(db), unverifiedDefault: [] };
}

/** Projects whose baselines recently migrated to a new capture environment, by name. */
async function migratedProjects(
  db: DatabaseAdapter,
): Promise<NonNullable<AdminSystemData["migrations"]>> {
  const migrations = await recentMigrations(db);
  if (migrations.length === 0) {
    return [];
  }
  const byId = new Map(
    (await new ProjectModel(db).list()).map((project) => [project.id, project] as const),
  );
  return migrations.flatMap(({ projectId, snapshots, latestBuildId }) => {
    const project = byId.get(projectId);
    return project ? [{ name: project.name, slug: project.slug, snapshots, latestBuildId }] : [];
  });
}

/** Projects that turned default-branch verification off (shown on the System page). */
async function unverifiedDefaultProjects(
  db: DatabaseAdapter,
): Promise<{ name: string; slug: string }[]> {
  const projects = await new ProjectModel(db).list();
  return projects
    .filter((project) => project.requireVerifiedDefault === false)
    .map((project) => ({ name: project.name, slug: project.slug }));
}
