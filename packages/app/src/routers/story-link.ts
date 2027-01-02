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

/**
 * What a story id may hold; the one check for every link form. Storybook's `sanitize` replaces ASCII
 * punctuation and keeps the rest of a title, so an id can hold any script's letters, marks and digits,
 * and non-ASCII symbols and punctuation (`größe--default`, `button-🎉--a`, `色・大--a`), with the
 * zero-width joiners that emoji and some scripts need. Whitespace, control characters, quotes and
 * every other ASCII symbol are refused.
 */
const STORY_ID =
  /^(?:[\p{L}\p{M}\p{N}._/-]|\u200C|\u200D|(?![\p{ASCII}\p{Pi}\p{Pf}])[\p{S}\p{P}])+$/u;
const MANAGER_PATH = /^\/(?<view>story|docs)\/(?<id>[^/]+)$/u;

/** The two parameters, besides the story, that the landing page hands to the preview. */
const STORY_PARAMS = ["globals", "args"] as const;
/** Longest value of one of them that is passed on; a longer one is dropped whole. */
const MAX_STORY_PARAM_LENGTH = 2048;

/**
 * A link's `globals` and `args`, and nothing else from its query. Storybook validates both itself,
 * so they are not parsed here: they are only ever re-encoded by `URLSearchParams`.
 */
export function storyParams(url: string): [string, string][] {
  const params = new URL(url).searchParams;
  return STORY_PARAMS.flatMap((name): [string, string][] => {
    const value = params.get(name) ?? "";
    return value && value.length <= MAX_STORY_PARAM_LENGTH ? [[name, value]] : [];
  });
}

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
  return id && STORY_ID.test(id)
    ? { storyId: id, viewMode: view === "docs" ? "docs" : undefined }
    : null;
}
