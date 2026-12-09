import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { breadcrumbs, currentTab, projectTabs, type NavUrls } from "./nav.ts";

const urls: NavUrls = {
  projects: () => "/projects",
  library: (slug) => `/p/${slug}/library`,
  buildsList: (slug) => `/p/${slug}/builds`,
  jobs: (slug) => `/p/${slug}/jobs`,
  settings: (slug) => `/p/${slug}/settings`,
  settingsTab: (slug, tab) => `/p/${slug}/settings/${tab}`,
};

describe("breadcrumbs (ancestors of the current page only)", () => {
  it("is empty when the page is itself the section or has no section", () => {
    expect(breadcrumbs({ active: "projects" }, urls)).toEqual([]);
    expect(breadcrumbs(undefined, urls)).toEqual([]);
    expect(breadcrumbs({ active: "builds", projectSlug: "docs" }, urls)).toEqual([]);
    expect(breadcrumbs({ active: "admin" }, urls)).toEqual([]);
    expect(breadcrumbs({ active: "profile" }, urls)).toEqual([]);
  });

  it("drops the section crumb when it is the only one and the active project tab", () => {
    expect(
      breadcrumbs({ active: "settings", projectSlug: "docs", trail: [{ label: "Tokens" }] }, urls),
    ).toEqual([]);
    expect(
      breadcrumbs({ active: "builds", projectSlug: "docs", trail: [{ label: "Build" }] }, urls),
    ).toEqual([]);
  });

  it("keeps a lone section crumb that is not a project tab (System, Profile)", () => {
    expect(breadcrumbs({ active: "admin", trail: [{ label: "Users" }] }, urls)).toEqual([
      { label: "System", href: "/admin" },
    ]);
    expect(breadcrumbs({ active: "profile", trail: [{ label: "Tokens" }] }, urls)).toEqual([
      { label: "Profile", href: "/profile" },
    ]);
  });

  it("includes intermediate levels but not the current page", () => {
    expect(
      breadcrumbs(
        {
          active: "builds",
          projectSlug: "docs",
          trail: [{ label: "main · abc1234", href: "/p/docs/builds/b1" }, { label: "Review" }],
        },
        urls,
      ),
    ).toEqual([
      { label: "Builds", href: "/p/docs/builds" },
      { label: "main · abc1234", href: "/p/docs/builds/b1" },
    ]);
  });

  it("drops a trailing trail item on pages without a section (new project)", () => {
    expect(breadcrumbs({ active: "projects", trail: [{ label: "New project" }] }, urls)).toEqual(
      [],
    );
  });

  it("never returns a crumb without a link", () => {
    const crumbs = breadcrumbs(
      {
        active: "settings",
        projectSlug: "docs",
        trail: [{ label: "Labels" }, { label: "pr: 12" }],
      },
      urls,
    );
    expect(crumbs.every((crumb) => crumb.href !== undefined)).toBe(true);
  });

  it("does not repeat the section when the trail names it again", () => {
    expect(
      breadcrumbs(
        {
          active: "library",
          projectSlug: "docs",
          trail: [{ label: "Library", href: "/p/docs/library" }, { label: "Design coverage" }],
        },
        urls,
      ),
    ).toEqual([]);
  });
});

describe("breadcrumb rule across every page", () => {
  const pagesDir = new URL("../pages/", import.meta.url);
  const sources = readdirSync(pagesDir)
    .filter(
      (name) => name.endsWith(".tsx") && !name.includes(".stories.") && !name.includes(".test."),
    )
    .map((name) => ({ name, text: readFileSync(new URL(name, pagesDir), "utf8") }));

  it("ends every declared trail with the current page, which has no link", () => {
    const bad: string[] = [];
    for (const { name, text } of sources) {
      for (const match of text.matchAll(/trail:\s*\[(?<value>[^\]]*)\]/gu)) {
        const items = [...(match[1] ?? "").matchAll(/\{[^{}]*\}/gu)].map((item) => item[0]);
        const last = items.at(-1);
        if (last?.includes("href")) {
          bad.push(`${name}: ${last}`);
        }
      }
    }
    expect(bad, "the last trail item is the current page and carries no href").toEqual([]);
  });

  it("gives every page below a section a trail", () => {
    const sections = ["admin", "profile"];
    const roots: Record<string, string> = { admin: "System", profile: "Profile" };
    const bad: string[] = [];
    const pairs = sources.flatMap(({ name, text }) =>
      sections.map((section) => ({ name, text, section })),
    );
    for (const { name, text, section } of pairs) {
      for (const match of text.matchAll(
        new RegExp(`title="([^"]+)"\\s+nav=\\{\\{\\s*active: "${section}"\\s*\\}\\}`, "gu"),
      )) {
        if (match[1] !== roots[section]) {
          bad.push(`${name}: ${match[1]} is not the ${section} root`);
        }
      }
    }
    expect(bad, "a page below System/Profile declares trail: [{ label }]").toEqual([]);
  });
});

describe("project tabs", () => {
  it("lists Builds, Library, Activity and Settings with exactly one current", () => {
    const tabs = projectTabs(urls, "docs", { active: "library", projectSlug: "docs" }, 0);
    expect(tabs.map((tab) => tab.label)).toEqual(["Builds", "Library", "Activity", "Settings"]);
    expect(tabs.filter((tab) => tab.current).map((tab) => tab.key)).toEqual(["library"]);
    expect(tabs[2]?.href).toBe("/p/docs/jobs");
  });

  it("carries the review count on Builds only, and only above zero", () => {
    const nav = { active: "builds", projectSlug: "docs" };
    expect(projectTabs(urls, "docs", nav, 3).map((tab) => tab.toReview)).toEqual([
      3,
      undefined,
      undefined,
      undefined,
    ]);
    expect(projectTabs(urls, "docs", nav, 0)[0]).not.toHaveProperty("toReview");
  });

  it("makes no tab current on System, the profile or the project list", () => {
    for (const active of ["admin", "profile", "projects"]) {
      expect(projectTabs(urls, "docs", { active }, 0).some((tab) => tab.current)).toBe(false);
      expect(currentTab({ active })).toBeNull();
    }
  });

  it("leaves Activity out when its page does not exist", () => {
    const nav = { active: "builds", projectSlug: "docs" };
    const tabs = projectTabs(urls, "docs", nav, 0, false);
    expect(tabs.map((tab) => tab.key)).toEqual(["builds", "library", "settings"]);
  });

  it("lets a page name its tab, so the Activity page is Activity and not Settings", () => {
    const nav = { active: "activity", tab: "activity" as const, projectSlug: "docs" };
    expect(currentTab(nav)).toBe("activity");
    expect(projectTabs(urls, "docs", nav, 0).find((tab) => tab.current)?.key).toBe("activity");
  });
});
