import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import type { DesignProvider } from "@storyshelf/core/adapter/design";
import type { NotifierProvider } from "@storyshelf/core/adapter/notifier";
import {
  credentialDaysLeft,
  DesignCredentialModel,
  DesignModel,
  LabelModel,
} from "@storyshelf/core/models";
import { PackageUsageModel } from "@storyshelf/core/models";
import { MemberModel } from "@storyshelf/core/models";
import { UserModel } from "@storyshelf/core/models";
import { NotificationChannelModel } from "@storyshelf/core/models";
import { NotificationSubscriptionModel } from "@storyshelf/core/models";
import { ProjectGroupMappingModel } from "@storyshelf/core/models";
import { ProjectModel } from "@storyshelf/core/models";
import { TokenModel } from "@storyshelf/core/models";
import { WebhookModel } from "@storyshelf/core/models";
import type { LabelType } from "@storyshelf/core/schema";
import type { Project } from "@storyshelf/core/schema";
import type { ProjectGroupMapping } from "@storyshelf/core/schema";
import type { Token } from "@storyshelf/core/schema";
import type { AuthUser } from "@storyshelf/core/types";
import { maskUrlForDisplay, sanitizeErrorText, type SecretInput } from "@storyshelf/core/utils";
import type { Context } from "hono";
import { credentialKeys } from "../credential-keys.ts";
import { unofferedIntegrations, unofferedReason } from "../integrations.ts";
import { notificationsPaused } from "../notifications-pause.ts";
import { hostOfTarget } from "../pages/delivery-log.tsx";
import {
  insightsShown,
  renderProjectSettingsPage,
  type SettingsFormState,
  type SettingsUnoffered,
} from "../pages/project-settings.tsx";
import type { SettingsAiData } from "../pages/settings-ai.tsx";
import type { DesignCredentialState } from "../pages/settings-design-credential.tsx";
import type { SettingsDesignData, SettingsDesignProvider } from "../pages/settings-design.tsx";
import type { SettingsGitData } from "../pages/settings-git.tsx";
import type { SettingsLink, SettingsLinkCandidate } from "../pages/settings-links.tsx";
import { memberIdentityOf, type SettingsMember } from "../pages/settings-members.tsx";
import type {
  SettingsMySubscription,
  SettingsNotificationChannel,
  SettingsNotifyProvider,
} from "../pages/settings-notifications.tsx";
import {
  isSettingsTab,
  SECTION_TAB,
  type SettingsSection,
  type SettingsTab,
} from "../pages/settings-tabs.ts";
import type { TokenSummary } from "../pages/settings-tokens.tsx";
import type { SettingsWebhook } from "../pages/settings-webhooks.tsx";
import { filterVisible } from "../project-visibility.ts";
import { readShelfDefaults } from "../shelf-defaults.ts";
import { getStore } from "../store.ts";
import { runnerTargets } from "../targets.ts";
import { loadDeliveryViews } from "./delivery-views.ts";
import { notFound, tokenProjectRole } from "./helpers.ts";
import { isSiteAdmin } from "./insights.handlers.ts";
import { loadGitSection } from "./settings-git-data.ts";
import { loadSettingsInsights } from "./settings-insights.ts";
/** Aggregated data for rendering a settings tab. */
export interface SettingsData {
  project: Project;
  links: SettingsLink[];
  linkCandidates: SettingsLinkCandidate[];
  design: SettingsDesignData;
  labelTypes: LabelType[];
  tokens: TokenSummary[];
  members: SettingsMember[];
  groupMappings: ProjectGroupMapping[];
  webhooks: SettingsWebhook[];
  notificationChannels: SettingsNotificationChannel[];
  notifyProviders: SettingsNotifyProvider[];
  mySubscription: SettingsMySubscription | null;
  isAdmin: boolean;
  git: SettingsGitData | null;
}

/** Tokens without hashes for the settings UI. */
async function loadTokenSummaries(db: DatabaseAdapter, projectId: string): Promise<TokenSummary[]> {
  const tokensDb = await new TokenModel(db).list(projectId);
  // With no auth adapter a project token may do anything (`authorizeToken`), whatever its owner's role.
  const roles = await Promise.all(
    tokensDb.map(async (token) =>
      getStore().authEnabled ? await tokenProjectRole(token, projectId) : "unrestricted",
    ),
  );
  return tokensDb.map((token, index) => summarizeToken(token, roles[index] ?? null));
}

/** A token row without its hash, plus the role it acts with. */
function summarizeToken(token: Token, role: TokenSummary["role"]): TokenSummary {
  const { hash: _hash, ...rest } = token;
  return Object.assign(rest, { role });
}

/** Webhook summaries for the settings UI. */
async function loadWebhookSummaries(
  db: DatabaseAdapter,
  projectId: string,
): Promise<SettingsWebhook[]> {
  const webhooksDb = await new WebhookModel(db).list(projectId);
  const deliveries = await loadDeliveryViews(
    db,
    projectId,
    "webhook",
    webhooksDb.map((webhook) => webhook.id),
  );
  return webhooksDb.map((webhook) => ({
    id: webhook.id,
    url: maskUrlForDisplay(webhook.url),
    events: WebhookModel.eventsOf(webhook),
    host: hostOfTarget(webhook.url),
    deliveries: deliveries.get(webhook.id) ?? [],
  }));
}

/** True when the user may administer the project. */
function isProjectAdmin(
  authEnabled: boolean,
  user: AuthUser | null,
  members: SettingsMember[],
): boolean {
  return (
    !authEnabled ||
    user?.role === "admin" ||
    members.some((member) => member.userId === user?.id && member.role === "admin")
  );
}

/** Label types + member roster for the settings UI. */
async function loadProjectRoster(
  db: DatabaseAdapter,
  projectId: string,
): Promise<{ labelTypes: LabelType[]; members: SettingsMember[] }> {
  const labelTypes = await new LabelModel(db).listTypes(projectId);
  const users = new UserModel(db);
  const rows = await new MemberModel(db).list(projectId);
  const members = await Promise.all(
    rows.map(async (member) =>
      Object.assign(member, memberIdentityOf(await users.get(member.userId))),
    ),
  );
  return { labelTypes, members };
}

/** Label types + member roster + group mappings for the settings UI. */
async function loadMembersSection(
  db: DatabaseAdapter,
  projectId: string,
): Promise<{
  labelTypes: LabelType[];
  members: SettingsMember[];
  groupMappings: ProjectGroupMapping[];
}> {
  const { labelTypes, members } = await loadProjectRoster(db, projectId);
  const groupMappings = await loadGroupMappings(db, projectId);
  return { labelTypes, members, groupMappings };
}

/** Group mappings for the members settings tab. */
async function loadGroupMappings(
  db: DatabaseAdapter,
  projectId: string,
): Promise<ProjectGroupMapping[]> {
  return await new ProjectGroupMappingModel(db).list(projectId);
}

/** Delivery kind of a stored channel's provider (unwired providers read as messages). */
function deliveryOf(
  notifiers: readonly NotifierProvider[],
  provider: string,
): SettingsNotificationChannel["delivery"] {
  return NotificationChannelModel.isStateKind(notifiers, provider) ? "state" : "message";
}

/** Channel summaries for the settings UI. */
async function loadNotificationChannels(
  db: DatabaseAdapter,
  secret: SecretInput,
  projectId: string,
  notifiers: readonly NotifierProvider[],
): Promise<SettingsNotificationChannel[]> {
  const rows = await new NotificationChannelModel(db, undefined, secret).list(projectId);
  // A channel of a kind the server does not offer is hidden, not deleted; System lists it (#1126).
  const offered = rows.filter((row) => unofferedReason(row.provider) === undefined);
  return offered.map((row) => ({
    id: row.id,
    provider: row.provider,
    delivery: deliveryOf(notifiers, row.provider),
    config: NotificationChannelModel.configOf(row),
    hasSecret: row.secretEncrypted !== null,
    events: NotificationChannelModel.eventsOf(row),
    enabled: row.enabled,
    lastError: row.lastError === null ? null : sanitizeErrorText(row.lastError, 500),
    lastErrorAt: row.lastErrorAt,
    lastDeliveredAt: row.lastDeliveredAt,
  }));
}

/** The viewer's own subscription for the settings UI (null when opted out). */
async function loadMySubscription(
  db: DatabaseAdapter,
  projectId: string,
  userId: string | undefined,
): Promise<SettingsMySubscription | null> {
  if (!userId) {
    return null;
  }
  const row = await new NotificationSubscriptionModel(db).getFor(projectId, userId);
  if (!row) {
    return null;
  }
  return {
    events: NotificationSubscriptionModel.eventsOf(row),
    via: NotificationSubscriptionModel.viaOf(row),
    enabled: row.enabled,
    reviewRequests: row.reviewRequests,
  };
}

/** Notification providers and my subscription for the UI (the channels are admin data). */
async function loadNotificationSection(
  db: DatabaseAdapter,
  projectId: string,
  userId: string | undefined,
  notifiers: readonly NotifierProvider[],
): Promise<{
  notifyProviders: SettingsNotifyProvider[];
  mySubscription: SettingsMySubscription | null;
}> {
  const mySubscription = await loadMySubscription(db, projectId, userId);
  const notifyProviders = notifiers.map((candidate) => ({
    kind: candidate.metadata.kind,
    name: candidate.metadata.name,
    delivery: deliveryOf(notifiers, candidate.metadata.kind),
  }));
  return { notifyProviders, mySubscription };
}

/** Admin-only data (#1473): what the settings page shows only to a project or site admin. */
interface AdminSettingsData {
  tokens: TokenSummary[];
  webhooks: SettingsWebhook[];
  notificationChannels: SettingsNotificationChannel[];
  design: SettingsDesignData;
  git: SettingsGitData | null;
}

/** What a caller below admin is given in place of `AdminSettingsData`: nothing was read. */
const NO_ADMIN_DATA: AdminSettingsData = {
  tokens: [],
  webhooks: [],
  notificationChannels: [],
  design: { files: [], components: [], providers: [] },
  git: null,
};

/**
 * Tokens, webhooks, channels, design credentials and git links, read only for an admin. This is the
 * data half of the settings gate (`ADMIN_ONLY_SECTIONS` is the markup half): a Viewer's page is
 * built from `NO_ADMIN_DATA`, so a section added later cannot leak what was never loaded.
 */
async function loadAdminData(project: Project, isAdmin: boolean): Promise<AdminSettingsData> {
  if (!isAdmin) {
    return NO_ADMIN_DATA;
  }
  const { db, config, design: designProviders, notifiers } = getStore();
  const keys = credentialKeys(config);
  return {
    tokens: await loadTokenSummaries(db, project.id),
    webhooks: await loadWebhookSummaries(db, project.id),
    notificationChannels: await loadNotificationChannels(db, keys, project.id, notifiers),
    design: await loadDesignSection(db, keys, designProviders, project.id),
    git: await loadGitSection(project),
  };
}

/** Package links plus the other projects that can be picked as upstream. */
async function loadLinksSection(
  db: DatabaseAdapter,
  project: Project,
): Promise<{ links: SettingsLink[]; linkCandidates: SettingsLinkCandidate[] }> {
  // Existing links name their upstream from the full list (they are this project's own
  // settings); only the picker of new upstreams is limited to projects the viewer can open.
  const projects = await new ProjectModel(db).list();
  const byId = new Map(projects.map((candidate) => [candidate.id, candidate]));
  const rows = await new PackageUsageModel(db).listLinks(project.id);
  const links = rows.flatMap((row) => {
    const upstream = byId.get(row.upstreamId);
    return upstream
      ? [{ packageName: row.packageName, upstreamSlug: upstream.slug, upstreamName: upstream.name }]
      : [];
  });
  const linkCandidates = (await filterVisible(db, getStore(), projects))
    .filter((candidate) => candidate.id !== project.id)
    .map((candidate) => ({ slug: candidate.slug, name: candidate.name }));
  return { links, linkCandidates };
}

/** Design files, component mappings and per-provider credential health for the Design tab (never a token). */
async function loadDesignSection(
  db: DatabaseAdapter,
  secret: SecretInput,
  providers: DesignProvider[],
  projectId: string,
): Promise<SettingsDesignData> {
  const model = new DesignModel(db, providers);
  const files = (await model.projectLinks(projectId)).map((link) => ({
    id: link.id,
    label: link.label ?? "Design file",
    url: link.url,
  }));
  const components = (await model.componentLinks(projectId)).map((link) => ({
    id: link.id,
    importPath: link.importPath ?? "",
    url: link.url,
  }));
  const credentials = new DesignCredentialModel(db, secret);
  const rows = await Promise.all(
    providers.map(async (provider) => await providerSettings(credentials, provider, projectId)),
  );
  return { files, components, providers: rows };
}

async function providerSettings(
  credentials: DesignCredentialModel,
  provider: DesignProvider,
  projectId: string,
): Promise<SettingsDesignProvider> {
  const { metadata } = provider;
  const maxAgeDays = metadata.credentialMaxAgeDays;
  const row = await credentials.info(projectId, metadata.kind);
  return {
    kind: metadata.kind,
    name: metadata.name,
    credentialLabel: metadata.credentialLabel,
    credentialHelp: metadata.credentialHelp,
    ...(metadata.credentialPlaceholder
      ? { credentialPlaceholder: metadata.credentialPlaceholder }
      : {}),
    urlHint: metadata.urlHint,
    ...(maxAgeDays === undefined ? {} : { maxAgeDays }),
    credential: row
      ? {
          status: credentialState(row.status),
          daysLeft: maxAgeDays === undefined ? null : credentialDaysLeft(row.createdAt, maxAgeDays),
          checkedAt: row.checkedAt,
        }
      : null,
  };
}

/** The stored status column as a known state (anything unrecognized reads as unknown). */
function credentialState(status: string): DesignCredentialState {
  return status === "ok" || status === "unauthorized" || status === "forbidden"
    ? status
    : "unknown";
}

async function loadSettingsData(slug: string): Promise<SettingsData | null> {
  const project = await new ProjectModel(getStore().db).getBySlug(slug);
  if (!project) {
    return null;
  }
  const { db, user, authEnabled, notifiers } = getStore();
  const roster = await loadMembersSection(db, project.id);
  const isAdmin = isProjectAdmin(authEnabled, user, roster.members);
  const notifications = await loadNotificationSection(db, project.id, user?.id, notifiers);
  const linksSection = await loadLinksSection(db, project);
  const adminData = await loadAdminData(project, isAdmin);
  return { project, ...roster, ...notifications, ...linksSection, ...adminData, isAdmin };
}

/** The Design tab is admin-only and not listed for anyone else: answer like a tab that does not exist. */
function assertTabVisible(tab: SettingsTab, isAdmin: boolean): void {
  if (tab === "design" && !isAdmin) {
    notFound("Not found");
  }
}

/**
 * Render the project settings page for a tab, or for the tab that holds a section (a refused form
 * names its section, and only that section shows the form state).
 */
export async function renderSettingsPage(
  c: Context,
  target: SettingsSection | SettingsTab,
  formState?: SettingsFormState,
): Promise<string> {
  const slug = c.req.param("slug") ?? "";
  const data = await loadSettingsData(slug);
  if (!data) {
    notFound("Project not found");
  }
  const tab = isSettingsTab(target) ? target : SECTION_TAB[target];
  assertTabVisible(tab, data.isAdmin);
  const insights = await loadSettingsInsights(data.project, tab === "insights");
  if (tab === "insights" && !insightsShown(insights)) {
    notFound("Nothing to show: capture is off and the project has no AI health digest");
  }
  return await renderProjectSettingsPage(
    {
      project: data.project,
      activeTab: tab,
      formSection: target === "access" ? undefined : target,
      insights,
      labelTypes: data.labelTypes,
      links: data.links,
      linkCandidates: data.linkCandidates,
      design: data.design,
      tokens: data.tokens,
      members: data.members,
      groupMappings: data.groupMappings,
      webhooks: data.webhooks,
      notificationChannels: data.notificationChannels,
      notifyProviders: data.notifyProviders,
      mySubscription: data.mySubscription,
      isAdmin: data.isAdmin,
      canDeleteProject: data.isAdmin && isSiteAdmin(c),
      git: data.git ?? undefined,
      notificationsPaused: data.notifyProviders.length > 0 && (await notificationsPaused()),
      ai: aiSettingsData(c),
      targets: await runnerTargets(),
      unoffered: unofferedFor(c),
      shelfDefaults: await readShelfDefaults(),
    },
    formState,
  );
}

/** What a site admin is told the server does not offer projects (issue #1126); nobody else is. */
function unofferedFor(c: Context): SettingsUnoffered | undefined {
  if (!isSiteAdmin(c)) {
    return undefined;
  }
  return {
    notifications: unofferedIntegrations("notifiers"),
    design: unofferedIntegrations("design"),
    git: true,
  };
}

/** AI availability and profile choices for the settings AI tab. */
function aiSettingsData(c: Context): SettingsAiData {
  const { ai } = getStore();
  return {
    available: ai !== undefined,
    profiles: ai?.profileNames() ?? [],
    defaultProfile: ai?.defaultProfile() ?? "",
    isSiteAdmin: isSiteAdmin(c),
  };
}

/** Trim a form value to a string, dropping files and blanks. */
export function asString(value: FormDataEntryValue | null): string | undefined {
  return typeof value === "string" ? value.trim() : undefined;
}
