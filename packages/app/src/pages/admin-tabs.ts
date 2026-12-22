/** The sections of the System area (issue #1520): one entry each in the page's section list. */
import { createUrlBuilder } from "@storyshelf/core/urls";

const urls = createUrlBuilder("/");

/** A section of System; the URL is `/admin` for the overview and `/admin/<section>` for the rest. */
export type AdminSection =
  | "overview"
  | "server"
  | "capture"
  | "jobs"
  | "storage"
  | "deliveries"
  | "git"
  | "people"
  | "defaults"
  | "ai";

/** The sections in the order the list shows them. */
export const ADMIN_SECTIONS: readonly AdminSection[] = [
  "overview",
  "server",
  "capture",
  "jobs",
  "storage",
  "deliveries",
  "git",
  "people",
  "defaults",
  "ai",
];

/** The list label of each section. */
export const ADMIN_LABELS: Record<AdminSection, string> = {
  overview: "Overview",
  server: "Server",
  capture: "Capture",
  jobs: "Jobs",
  storage: "Storage",
  deliveries: "Deliveries",
  git: "Git",
  people: "People",
  defaults: "Defaults",
  ai: "AI usage",
};

/** What decides whether a section is offered: `testing` pages need testing, AI needs a profile. */
export interface AdminSectionContext {
  testing: boolean;
  aiEnabled: boolean;
  /** `people` needs sign-in to be on: without it there are no accounts to list. */
  authEnabled?: boolean;
}

/** The sections this instance offers: Capture needs testing, AI usage needs AI. */
export function adminSectionsShown(context: AdminSectionContext): AdminSection[] {
  return ADMIN_SECTIONS.filter((section) => {
    if (section === "capture" || section === "jobs") {
      return context.testing;
    }
    if (section === "people") {
      return context.authEnabled === true;
    }
    return section !== "ai" || (context.testing && context.aiEnabled);
  });
}

/** Where a section lives. */
export function adminHref(section: AdminSection): string {
  return urls.admin(section === "overview" ? undefined : section);
}
