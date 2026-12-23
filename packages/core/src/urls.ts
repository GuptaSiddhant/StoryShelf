import { contentHostLabel, isAliasLabel } from "./content-hosts.ts";
import { adminLinks, type AdminUrls } from "./urls-admin.ts";

export type { AdminUrls } from "./urls-admin.ts";

/** Options of {@link UrlBuilder.component}. */
export interface ComponentUrlOptions {
  /** Show this build's states, results and comments instead of the newest build that has the file. */
  build?: string | undefined;
  /** Open this tab of the component page. */
  tab?: string | undefined;
}

/**
 * The query string of a component page: `?build=` and `?tab=` when given, else nothing. `path`
 * is the import path itself, for the one case that cannot travel in the URL path (see
 * {@link hasDotSegment}).
 */
function componentQuery(options: ComponentUrlOptions | undefined, path?: string): string {
  const params = new URLSearchParams();
  if (path !== undefined) {
    params.set("path", path);
  }
  if (options?.build) {
    params.set("build", options.build);
  }
  if (options?.tab !== undefined) {
    params.set("tab", options.tab);
  }
  const query = params.toString();
  return query === "" ? "" : `?${query}`;
}

/** Type-safe URL builder for project pages and published Storybooks. */
export interface UrlBuilder extends AdminUrls {
  projectsList(): string;
  projects(): string;
  project(slug: string): string;
  projectsNew(): string;
  buildsList(slug: string): string;
  /** The builds page form that cancels older unfinished builds (`POST`, a page route). */
  buildsCancel(slug: string): string;
  /** The one build page (overview and review). `GET /projects/:slug/builds/:id` still redirects to it for old links. */
  build(slug: string, buildId: string): string;
  buildDiff(slug: string, buildId: string): string;
  /** The API route that re-diffs a build's undecided snapshots against the current baselines (`POST`). */
  buildRediff(slug: string, buildId: string): string;
  /** Review page of one snapshot: the build's diff page with that snapshot selected. */
  snapshot(slug: string, buildId: string, snapshotId: string): string;
  library(slug: string): string;
  /** Design coverage page: stories vs design links vs drift. */
  designCoverage(slug: string): string;
  jobs(slug: string): string;
  labels(slug: string): string;
  label(slug: string, key: string, value: string): string;
  /** Stable component page, keyed by the story file's import path; `build` selects one build, `tab` one of its tabs. */
  component(slug: string, importPath: string, options?: ComponentUrlOptions): string;
  storybook(slug: string): string;
  storybookLabel(slug: string, key: string, value: string): string;
  storybookBuild(slug: string, buildId: string): string;
  /** The full Storybook UI of one build: `<storybookBuild>/index.html`, never `iframe.html`. */
  storybookIndex(slug: string, buildId: string): string;
  /**
   * One entry of a build's published Storybook, through `index.html` so it opens the whole UI:
   * `?path=/story/<id>` for a story, `?path=/docs/<id>` for a docs entry.
   */
  storybookStory(slug: string, buildId: string, entryId: string, kind: "story" | "docs"): string;
  /** The log section of the build page. */
  buildLog(slug: string, buildId: string): string;
  /** The retry control of the build page. */
  buildRetry(slug: string, buildId: string): string;
  /** Every capture attempt of a build. */
  attempts(slug: string, buildId: string): string;
  /** One capture attempt, by its number; `level` (`warn` or `error`) filters its log. */
  attempt(slug: string, buildId: string, attemptNo: number, level?: "warn" | "error"): string;
  /** The plain-text log of one capture attempt. */
  attemptLog(slug: string, buildId: string, attemptNo: number): string;
  /** The project settings page on its first tab (General). */
  settings(slug: string): string;
  /** One tab of the project settings: `general`, `capture`, `review`, `access` or `insights`. */
  settingsTab(slug: string, tab: string): string;
  short(id: string): string;
}

/** The scheme prefix of a content link: the root's own, or protocol-relative for a relative root. */
function contentScheme(root: string): string {
  return /^https?:\/\//iu.test(root) ? `${new URL(root).protocol}//` : "//";
}

/** The links a pull-request comment adds: the Storybook through `index.html`, and the build page's sections. */
function commentLinks(
  root: string,
  storybookBuild: (slug: string, buildId: string) => string,
): Pick<UrlBuilder, "storybookIndex" | "storybookStory" | "buildLog" | "buildRetry"> {
  return {
    storybookIndex: (slug, buildId) => `${storybookBuild(slug, buildId)}/index.html`,
    storybookStory: (slug, buildId, entryId, kind) =>
      `${storybookBuild(slug, buildId)}/index.html?path=/${kind}/${encodeURIComponent(entryId)}`,
    buildLog: (slug, buildId) => `${root}/projects/${slug}/builds/${buildId}/diff#log`,
    buildRetry: (slug, buildId) => `${root}/projects/${slug}/builds/${buildId}/diff#retry`,
  };
}

/** The capture-attempt pages of a build: the list, one attempt and its plain-text log. */
function attemptLinks(root: string): Pick<UrlBuilder, "attempts" | "attempt" | "attemptLog"> {
  return {
    attempts: (slug, buildId) => `${root}/projects/${slug}/builds/${buildId}/attempts`,
    attempt: (slug, buildId, attemptNo, level) =>
      `${root}/projects/${slug}/builds/${buildId}/attempts/${attemptNo}${level ? `?level=${level}` : ""}`,
    attemptLog: (slug, buildId, attemptNo) =>
      `${root}/projects/${slug}/builds/${buildId}/attempts/${attemptNo}/log.txt`,
  };
}

/** The project settings pages. */
function settingsLinks(root: string): Pick<UrlBuilder, "settings" | "settingsTab"> {
  return {
    settings: (slug) => `${root}/projects/${slug}/settings/general`,
    settingsTab: (slug, tab) => `${root}/projects/${slug}/settings/${tab}`,
  };
}

/**
 * Create a URL builder rooted at the given base URL.
 *
 * @param baseUrl - Public root URL of the shelf server.
 * @param contentHosts - `subdomain` hosting only (ADR 0051): `<baseDomain>[:port]`, as
 *   `contentHostSuffix(config)` gives it. A build then links to its content host
 *   `<build-id>.<contentHosts>` and a project to its alias host `<slug>.<contentHosts>`.
 * @returns The URL builder.
 */
export function createUrlBuilder(baseUrl: string, contentHosts?: string): UrlBuilder {
  const root = baseUrl.replace(/\/+$/u, "");
  const scheme = contentScheme(root);
  const storybookBuild = (slug: string, buildId: string): string =>
    contentHosts
      ? `${scheme}${contentHostLabel(buildId)}.${contentHosts}`
      : `${root}/projects/${slug}/storybook/build/${buildId}`;

  return {
    projectsList: () => root || "/",
    projects: () => `${root}/projects`,
    project: (slug) => `${root}/projects/${slug}`,
    projectsNew: () => `${root}/projects/new`,
    buildsList: (slug) => `${root}/projects/${slug}/builds`,
    ...attemptLinks(root),
    ...adminLinks(root),
    buildsCancel: (slug) => `${root}/projects/${slug}/builds/cancel`,
    build: (slug, buildId) => `${root}/projects/${slug}/builds/${buildId}/diff`,
    buildDiff: (slug, buildId) => `${root}/projects/${slug}/builds/${buildId}/diff`,
    buildRediff: (slug, buildId) => `${root}/api/v1/projects/${slug}/builds/${buildId}/rediff`,
    snapshot: (slug, buildId, snapshotId) =>
      `${root}/projects/${slug}/builds/${buildId}/diff?snapshot=${encodeURIComponent(snapshotId)}`,
    library: (slug) => `${root}/projects/${slug}/library`,
    designCoverage: (slug) => `${root}/projects/${slug}/design/coverage`,
    jobs: (slug) => `${root}/projects/${slug}/jobs`,
    labels: (slug) => `${root}/projects/${slug}/labels`,
    label: (slug, key, value) => {
      const page = `${root}/projects/${slug}/labels/${encodeURIComponent(key)}/`;
      return hasDotSegment(value)
        ? `${page}?value=${encodeURIComponent(value)}`
        : `${page}${encodePath(value)}`;
    },
    component: (slug, importPath, options) => {
      const path = importPath.replace(/^(?:\.\/)+/u, "");
      const page = `${root}/projects/${slug}/components/`;
      return hasDotSegment(path)
        ? `${page}${componentQuery(options, path)}`
        : `${page}${encodePath(path)}${componentQuery(options)}`;
    },
    storybook: (slug) =>
      contentHosts && isAliasLabel(slug)
        ? `${scheme}${slug}.${contentHosts}`
        : `${root}/projects/${slug}/storybook`,
    storybookLabel: (slug, key, value) =>
      `${root}/projects/${slug}/storybook/${encodeURIComponent(key)}/${encodePath(value)}`,
    storybookBuild,
    ...commentLinks(root, storybookBuild),
    ...settingsLinks(root),
    short: (id) => `${root}/_/${id}/`,
  };
}

/**
 * Embeddable image URL check for IdP-supplied avatars: `https:` and
 * app-relative paths only, so `javascript:`/`data:` payloads fall back.
 */
export function safeImageUrl(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  if (value.startsWith("/") && !value.startsWith("//")) {
    return value;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Encode a value that may hold slashes (a label value, a branch, an import path) as URL path
 * segments: each segment is escaped (`?`, `#` and `%` included), the slashes stay.
 */
function encodePath(value: string): string {
  return value
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Whether a value has a path segment that is exactly `.` or `..`. A browser, and `new URL`,
 * resolve such a segment (even as `%2E%2E`) before the request, so the link would open another
 * page. These values travel in the query string of the same page instead (`?value=`, `?path=`);
 * the routes accept both forms. Every other value keeps its path form.
 */
export function hasDotSegment(value: string): boolean {
  return value.split("/").some((segment) => segment === "." || segment === "..");
}
