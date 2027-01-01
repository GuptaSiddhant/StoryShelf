/**
 * The story a shared Storybook link names, in any of its forms: the manager's own
 * `?path=/story/<id>` or `?path=/docs/<id>`, the portal's copy-link `?storyId=<id>` (with
 * `&viewMode=docs`), or the preview's `?id=<id>`. The landing page frames that story, and a link
 * that ends at a Storybook manager is rewritten to `?path=`, the only form the manager reads (#360).
 */

/** One entry of a published Storybook: a story, or a docs page when `viewMode` is `docs`. */
export interface LinkedStory {
  storyId: string;
  viewMode: "docs" | undefined;
}

const STORY_ID = /^[a-zA-Z0-9._/-]+$/u;
const MANAGER_PATH = /^\/(?<view>story|docs)\/(?<id>[a-zA-Z0-9._-]+)$/u;

/** The story a landing link names, or null: `storyId` first, then `path`, then `id`. */
export function linkedStory(url: string): LinkedStory | null {
  const params = new URL(url).searchParams;
  return (
    storyParam(params, "storyId") ??
    managerPath(params.get("path") ?? "") ??
    storyParam(params, "id")
  );
}

/**
 * The query the manager reads for a `?storyId=` or `?id=` link, other parameters (`globals`,
 * `args`) kept. `undefined` when the query needs no rewriting: it names no story, or already has
 * `path`.
 */
export function managerSearch(url: string): string | undefined {
  const params = new URL(url).searchParams;
  const story =
    storyParam(params, "storyId") ?? (params.has("path") ? null : storyParam(params, "id"));
  if (story === null) {
    return undefined;
  }
  const mapped = new URLSearchParams({ path: `/${story.viewMode ?? "story"}/${story.storyId}` });
  for (const [name, value] of params) {
    if (!["storyId", "id", "viewMode", "path"].includes(name)) {
      mapped.append(name, value);
    }
  }
  return `?${mapped.toString()}`;
}

function storyParam(params: URLSearchParams, name: "storyId" | "id"): LinkedStory | null {
  const storyId = params.get(name)?.trim() ?? "";
  const viewMode = params.get("viewMode") === "docs" ? "docs" : undefined;
  return STORY_ID.test(storyId) ? { storyId, viewMode } : null;
}

function managerPath(path: string): LinkedStory | null {
  const { view, id } = MANAGER_PATH.exec(path)?.groups ?? {};
  return id ? { storyId: id, viewMode: view === "docs" ? "docs" : undefined } : null;
}
