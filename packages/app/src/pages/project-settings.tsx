import type { RunnerTarget } from "@storyshelf/core/adapter/capture-runner";
import { readOwnerRules, type ShelfDefaults } from "@storyshelf/core/models";
import type { LabelType } from "@storyshelf/core/schema";
import type { Project } from "@storyshelf/core/schema";
import type { ProjectGroupMapping } from "@storyshelf/core/schema";
import { createUrlBuilder } from "@storyshelf/core/urls";
import { DocumentLayout, type RenderedContent } from "../shell/document.tsx";
import { getStore, testingEnabled } from "../store.ts";
import { PageHeader, SubNavLayout, VStack } from "../ui/components.tsx";
import type { UnofferedIntegrationView } from "./integrations-unoffered.tsx";
import { renderSettingsAi, type SettingsAiData } from "./settings-ai.tsx";
import { renderSettingsCapture } from "./settings-capture.tsx";
import { ComponentOwnersCard } from "./settings-component-owners.tsx";
import { renderSettingsDesign, type SettingsDesignData } from "./settings-design.tsx";
import { renderSettingsGeneral } from "./settings-general.tsx";
import { renderGitNotConnected, renderSettingsGit, type SettingsGitData } from "./settings-git.tsx";
import { renderSettingsInsights, type SettingsInsightsData } from "./settings-insights.tsx";
import { renderSettingsLabels } from "./settings-labels.tsx";
import {
  renderSettingsLinks,
  type SettingsLink,
  type SettingsLinkCandidate,
} from "./settings-links.tsx";
import { renderSettingsMembers, type SettingsMember } from "./settings-members.tsx";
import {
  renderSettingsNotifications,
  type SettingsMySubscription,
  type SettingsNotificationChannel,
  type SettingsNotifyProvider,
} from "./settings-notifications.tsx";
import { renderSettingsReview } from "./settings-review.tsx";
import {
  ADMIN_ONLY_SECTIONS,
  SECTION_TAB,
  SETTINGS_TABS,
  TAB_LABELS,
  sectionsOf,
  type SettingsSection,
  type SettingsTab,
} from "./settings-tabs.ts";
import { renderSettingsTests } from "./settings-tests.tsx";
import { renderSettingsThresholds } from "./settings-thresholds.tsx";
import { renderSettingsTokens, type TokenSummary } from "./settings-tokens.tsx";
import { renderSettingsWebhooks, type SettingsWebhook } from "./settings-webhooks.tsx";

/** Data required to render the project settings page with its active tab. */
export interface ProjectSettingsData {
  project: Project;
  activeTab: SettingsTab;
  /** The section a refused form belongs to: it alone shows `formState`. */
  formSection?: SettingsSection | undefined;
  /** The Git section (ADR 0054); omitted while the server has no git connection. */
  git?: SettingsGitData | undefined;
  /** The Insights tab; omitted when nothing on it applies (hosting-only, no AI). */
  insights?: SettingsInsightsData | undefined;
  labelTypes: LabelType[];
  links: SettingsLink[];
  linkCandidates: SettingsLinkCandidate[];
  design: SettingsDesignData;
  tokens: TokenSummary[];
  members: SettingsMember[];
  groupMappings: ProjectGroupMapping[];
  webhooks: SettingsWebhook[];
  notificationChannels: SettingsNotificationChannel[];
  notifyProviders: SettingsNotifyProvider[];
  mySubscription: SettingsMySubscription | null;
  isAdmin: boolean;
  /** The viewer is a site admin and may delete the project (omitted ⇒ no danger zone). */
  canDeleteProject?: boolean | undefined;
  /** Notifiers are wired but no public origin resolves (ADR 0014, decision 11). */
  notificationsPaused?: boolean | undefined;
  /** AI availability and the profile choices (omitted ⇒ AI off). */
  ai?: SettingsAiData;
  /** What the capture runner offers (ADR 0007); omitted when it publishes no list. */
  targets?: readonly RunnerTarget[] | undefined;
  /**
   * Integrations the server does not offer projects (issue #1126), by section. Set only for a site
   * admin, who sees one line naming them; project admins see nothing.
   */
  unoffered?: SettingsUnoffered | undefined;
  /** The shelf defaults (ADR 0055): a field whose value differs from a set one says so. */
  shelfDefaults?: ShelfDefaults | undefined;
}

/** The integrations a site admin is told are not offered, per settings section. */
export interface SettingsUnoffered {
  notifications: readonly UnofferedIntegrationView[];
  design: readonly UnofferedIntegrationView[];
  /** The server has no git connection: the Git section is left out, and site admins are told. */
  git?: boolean;
}

/** Form state shared by the settings tabs (field errors, global error, one-time secret). */
export interface SettingsFormState {
  errors?: Record<string, string>;
  globalError?: string;
  secret?: string;
  /** Confirmed public origin, for the upload command shown with a new token. */
  origin?: string;
  /** Label type key whose edit form is open (labels tab). */
  editKey?: string;
  /** Members tab: a refused component-owners submission, shown again as typed. */
  ownerText?: string;
  ownerProblems?: { line: number; message: string }[];
}

/** Sections that are `testing` pages: hidden on a hosting-only instance. */
const TESTING_SECTIONS: ReadonlySet<SettingsSection> = new Set([
  "thresholds",
  "capture",
  "tests",
  "ai",
]);

/**
 * Integration sections with nothing offered (issue #1126) are left out, unless a site admin is
 * told what is missing or a refused form of that section must say why.
 */
function integrationShown(section: SettingsSection, data: ProjectSettingsData): boolean {
  if (data.formSection === section) {
    // A refused form still says why, even with nothing left to offer.
    return true;
  }
  if (section === "notifications") {
    return data.notifyProviders.length > 0 || (data.unoffered?.notifications.length ?? 0) > 0;
  }
  if (section === "design") {
    return data.design.providers.length > 0 || (data.unoffered?.design.length ?? 0) > 0;
  }
  if (section === "git") {
    return data.git !== undefined || data.unoffered?.git === true;
  }
  return true;
}

/**
 * A section shows when its page exists: admin-only sections need an admin (#1473), `testing`
 * sections need testing, the AI section needs AI, and an integration section needs an offered
 * provider (or a site admin to tell).
 */
function sectionShown(section: SettingsSection, data: ProjectSettingsData): boolean {
  if (ADMIN_ONLY_SECTIONS.has(section) && !data.isAdmin) {
    return false;
  }
  if (TESTING_SECTIONS.has(section) && !testingEnabled()) {
    return false;
  }
  if (!integrationShown(section, data)) {
    return false;
  }
  return section !== "ai" || data.ai?.available === true;
}

/** Whether the Insights tab has anything to show: capture numbers and jobs need testing, the digest needs AI. */
export function insightsShown(insights: SettingsInsightsData | undefined): boolean {
  return insights !== undefined && (insights.testing || insights.health !== null);
}

/** The entries the section list offers: Insights only when it has content. */
export function shownTabs(data: ProjectSettingsData): SettingsTab[] {
  return SETTINGS_TABS.filter((tab) => {
    if (tab === "insights") return insightsShown(data.insights);
    // An admin-only tab is left out for everyone else rather than shown empty.
    return sectionsOf(tab).some((section) => sectionShown(section, data));
  });
}

type SectionRenderer = (data: ProjectSettingsData, formState?: SettingsFormState) => unknown;

/** How each section renders; the Review & notifications sections are split off to stay readable. */
const REVIEW_SECTIONS: Partial<Record<SettingsSection, SectionRenderer>> = {
  review: (data, formState) =>
    renderSettingsReview(data.project, formState, data.isAdmin, data.shelfDefaults),
  owners: (data, formState) => (
    <ComponentOwnersCard
      project={data.project}
      rules={readOwnerRules(data.project.componentOwners)}
      isAdmin={data.isAdmin}
      formState={formState}
    />
  ),
  git: (data, formState) =>
    data.git
      ? renderSettingsGit(data.project, data.git, data.isAdmin, formState)
      : renderGitNotConnected(),
  labels: (data, formState) =>
    renderSettingsLabels(data.project, data.labelTypes, data.isAdmin, formState),
  notifications: (data, formState) =>
    renderSettingsNotifications(
      data.project,
      data.notificationChannels,
      data.notifyProviders,
      data.mySubscription,
      data.isAdmin,
      formState,
      data.notificationsPaused,
      data.unoffered?.notifications,
    ),
};

const SECTIONS: Partial<Record<SettingsSection, SectionRenderer>> = {
  ...REVIEW_SECTIONS,
  general: (data, formState) =>
    renderSettingsGeneral(data.project, formState, data.isAdmin, data.canDeleteProject),
  links: (data, formState) =>
    renderSettingsLinks(data.project, data.links, data.linkCandidates, data.isAdmin, formState),
  thresholds: (data, formState) =>
    renderSettingsThresholds(data.project, formState, data.isAdmin, data.shelfDefaults),
  capture: (data, formState) =>
    renderSettingsCapture(data.project, data.isAdmin, formState, data.targets, data.shelfDefaults),
  tests: (data, formState) =>
    renderSettingsTests(data.project, data.isAdmin, formState, data.shelfDefaults),
  ai: (data, formState) => renderSettingsAi(data.project, data.ai, formState),
  design: (data, formState) =>
    renderSettingsDesign(
      data.project,
      data.design,
      data.isAdmin,
      formState,
      data.unoffered?.design,
    ),
  members: (data, formState) =>
    renderSettingsMembers(data.project, data.members, data.groupMappings, data.isAdmin, formState),
  tokens: (data, formState) =>
    renderSettingsTokens(data.project, data.tokens, data.isAdmin, data.members, formState),
  webhooks: (data, formState) =>
    renderSettingsWebhooks(data.project, data.webhooks, data.isAdmin, formState),
  insights: (data) => (data.insights ? renderSettingsInsights(data.project, data.insights) : null),
};

function sectionBody(
  section: SettingsSection,
  data: ProjectSettingsData,
  formState?: SettingsFormState,
): unknown {
  return SECTIONS[section]?.(data, formState) ?? null;
}

/**
 * Links made before sections moved tabs carry an anchor (`/settings/capture#ai`) the server never
 * sees. This hands a section anchor that lives on another tab to that tab, keeping the anchor.
 */
function movedAnchorScript(slug: string): string {
  const urls = createUrlBuilder("/");
  const where: Record<string, string> = {};
  for (const section of Object.keys(SECTION_TAB) as SettingsSection[]) {
    where[section] = urls.settingsTab(slug, SECTION_TAB[section]);
  }
  const json = JSON.stringify(where).replaceAll("<", "\\u003c");
  return `(function(){var w=${json},h=location.hash.slice(1);if(!w[h]||document.getElementById(h))return;if(location.pathname!==w[h])location.replace(w[h]+location.search+"#"+h);})();`;
}

/** The sections of the active tab, each under its own anchor; a refused form shows only on its section. */
function renderActiveTab(data: ProjectSettingsData, formState?: SettingsFormState): unknown {
  return (
    <VStack gap="lg">
      {sectionsOf(data.activeTab)
        .filter((section) => sectionShown(section, data))
        .map((section) => (
          <div id={section}>
            {sectionBody(section, data, data.formSection === section ? formState : undefined)}
          </div>
        ))}
      <script dangerouslySetInnerHTML={{ __html: movedAnchorScript(data.project.slug) }} />
    </VStack>
  );
}

/** Project settings: a section list beside the page (the section is in the URL) and its blocks. */
export function renderProjectSettingsPage(
  data: ProjectSettingsData,
  formState?: SettingsFormState,
): RenderedContent {
  const { project, activeTab } = data;
  const urls = createUrlBuilder("/", getStore().config.publishedBaseDomain);
  return (
    <DocumentLayout
      layout="sections"
      title={`${project.name} · ${TAB_LABELS[activeTab]}`}
      nav={{
        active: "settings",
        ...(activeTab === "insights" ? { tab: "activity" as const } : {}),
        projectSlug: project.slug,
        projectName: project.name,
        trail: activeTab === "general" ? [] : [{ label: TAB_LABELS[activeTab] }],
      }}
    >
      <PageHeader
        title="Project settings"
        description={<>Settings, access and insights for {project.name}.</>}
      />
      <SubNavLayout
        label="Settings sections"
        items={shownTabs(data).map((tab) => ({
          label: TAB_LABELS[tab],
          href: urls.settingsTab(project.slug, tab),
          active: activeTab === tab,
        }))}
      >
        {renderActiveTab(data, formState)}
      </SubNavLayout>
    </DocumentLayout>
  );
}

export type { SettingsSection, SettingsTab };
