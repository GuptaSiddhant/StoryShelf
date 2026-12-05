/**
 * The one owner of every link into the public docs site and the project's issue tracker. A page,
 * a header or a menu asks here; `docs-urls.test.ts` fails on a new literal elsewhere (#1536).
 */
const DOCS_SITE = "https://storyshelf.js.org/";
const ISSUES_NEW = "https://github.com/GuptaSiddhant/StoryShelf/issues/new";

/** A page of the docs site: `docsUrl("guides/api/")`; no argument is the site's home. */
export function docsUrl(path = ""): string {
  return `${DOCS_SITE}${path.replace(/^\/+/u, "")}`;
}

/** The public API guide, shared by the api-catalog document and the `Link` header (#1506). */
export const API_DOCS_URL = docsUrl("guides/api/");

/** The remote-browsers guide, linked from the capture targets card. */
export const REMOTE_BROWSERS_GUIDE = docsUrl("guides/remote-browsers/");

/** The docs site's home, the help menu's Documentation entry. */
export const DOCS_HOME_URL = docsUrl();

/** The release notes of the running version (the changelog page anchors each version). */
export function whatsNewUrl(version: string): string {
  return docsUrl(`changelog/#v${version.replaceAll(/[^0-9A-Za-z.+-]/gu, "")}`);
}

/**
 * A new issue prefilled with the running version only: never the origin, a user or a project, so
 * the link reveals nothing about the instance.
 */
export function reportProblemUrl(version: string): string {
  const body = `StoryShelf version: ${version}\n\nWhat happened:\n`;
  return `${ISSUES_NEW}?${new URLSearchParams({ body }).toString()}`;
}
