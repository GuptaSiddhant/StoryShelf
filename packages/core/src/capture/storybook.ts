import { loadDepGraph, STATS_FILENAME, type DepGraph } from "@storyshelf/affected";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ModeMap,
  StoryEntry,
  StoryParameters,
  StorySourceAdapter,
  StoryViewportConfig,
  StoryViewportDefinition,
  Viewport,
} from "../adapters/story-source.ts";
import type { DiscoverOptions } from "../adapters/story-source.ts";
import { extractDesignUrl, type DesignUrlParser } from "./design.ts";
import { declaredIgnoreSelectors } from "./ignore-regions.ts";
import { applyModes, buildGlobalsParam } from "./modes.ts";

interface StorybookIndex {
  v: number;
  entries: Record<
    string,
    {
      id: string;
      name: string;
      title: string;
      importPath?: string;
      tags?: string[];
      type: string;
      subtype?: string;
      /** Test entries only: the id of the story the `.test()` is written under. */
      parent?: string;
      parameters?: StorybookParameters;
    }
  >;
}

/** Story parameters as serialized by the Storybook index. */
interface StorybookParameters {
  chromatic?: StoryParameters;
  storyshelf?: StoryParameters & { figma?: unknown };
  viewport?: StoryViewportConfig;
  design?: unknown;
}

/** The `globals` shape of a story entry read from the preview's `extract()` (Storybook 9+). */
interface StoryGlobalsLike {
  viewport?: { value?: unknown };
}

/** A story entry as `mergeParameters` reads it: index parameters, plus preview globals when known. */
interface MergeableEntry {
  parameters?: StorybookParameters;
  /** Resolved globals: project `initialGlobals` overlaid by the story's `globals`. */
  globals?: StoryGlobalsLike;
  /** Only the story's own `globals`. */
  storyGlobals?: StoryGlobalsLike;
}

function viewportNameOf(globals: StoryGlobalsLike | undefined): string | undefined {
  const value = globals?.viewport?.value;
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Carry the viewport named by `globals` (and the inline `parameters.viewport`) onto the parameters. */
function withViewport(merged: StoryParameters, entry: MergeableEntry): void {
  const storyGlobalViewport = viewportNameOf(entry.storyGlobals);
  const globalViewport = viewportNameOf(entry.globals);
  if (!entry.parameters?.viewport && !storyGlobalViewport && !globalViewport) return;
  merged.viewport = {
    ...entry.parameters?.viewport,
    ...(storyGlobalViewport ? { storyGlobalViewport } : {}),
    ...(globalViewport ? { globalViewport } : {}),
  };
}

/** Merge the `chromatic` and `storyshelf` parameter layers (`storyshelf` wins). */
export function mergeParameters(entry: MergeableEntry): StoryParameters | undefined {
  const { figma: _figma, ...storyshelf } = entry.parameters?.storyshelf ?? {};
  const merged: StoryParameters = { ...entry.parameters?.chromatic, ...storyshelf };
  const modes = mergeModes(entry.parameters?.chromatic?.modes, entry.parameters?.storyshelf?.modes);
  if (modes) merged.modes = modes;
  withViewport(merged, entry);
  if ("ignoreSelectors" in merged) {
    const declared = declaredIgnoreSelectors(merged.ignoreSelectors);
    if (declared) merged.ignoreSelectors = declared;
    else delete merged.ignoreSelectors;
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/** Union both parameter keys' modes by name (`storyshelf` wins per mode). */
function mergeModes(chromatic?: ModeMap, storyshelf?: ModeMap): ModeMap | undefined {
  const merged = { ...chromatic, ...storyshelf };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * The Storybook `MINIMAL_VIEWPORTS` snapshot used to resolve a story's
 * `defaultViewport` name at capture time. Dimensions are the documented
 * stable set; inline `parameters.viewport.viewports` always win over these.
 */
export const STORYBOOK_BUILTIN_VIEWPORTS: Readonly<Record<string, Viewport>> = {
  mobile1: { name: "mobile1", width: 320, height: 568 },
  mobile2: { name: "mobile2", width: 414, height: 896 },
  tablet: { name: "tablet", width: 834, height: 1112 },
  desktop: { name: "desktop", width: 1024, height: 1280 },
};

/**
 * Resolve the viewports a story should be captured at: the project's global
 * list plus the story's Storybook default viewport (union), deduplicated by
 * name. An unresolvable or duplicate default contributes nothing extra.
 */
export function resolveStoryViewports(
  entry: Pick<StoryEntry, "parameters">,
  globalViewports: Viewport[],
): Viewport[] {
  const resolved = storyViewport(entry);
  const withDefault =
    resolved && !globalViewports.some((v) => v.name === resolved.name)
      ? [...globalViewports, resolved]
      : [...globalViewports];
  return applyModes(entry.parameters?.modes, withDefault, (name) => namedViewport(entry, name));
}

/** Resolve a Storybook viewport name via the story's inline config, then builtins. */
function namedViewport(entry: Pick<StoryEntry, "parameters">, name: string): Viewport | undefined {
  const inline = entry.parameters?.viewport?.viewports?.[name];
  return (
    (inline ? viewportFromInline(name, inline) : undefined) ?? STORYBOOK_BUILTIN_VIEWPORTS[name]
  );
}

/** Story `globals`, then project `initialGlobals`, then `parameters.viewport.defaultViewport` (8.6 to 10). */
function viewportName(config: StoryViewportConfig | undefined): string | undefined {
  return config?.storyGlobalViewport ?? config?.globalViewport ?? config?.defaultViewport;
}

function storyViewport(entry: Pick<StoryEntry, "parameters">): Viewport | undefined {
  const config = entry.parameters?.viewport;
  const name = viewportName(config);
  const inline = name ? config?.viewports?.[name] : undefined;
  const resolved =
    name && inline
      ? viewportFromInline(name, inline)
      : name
        ? STORYBOOK_BUILTIN_VIEWPORTS[name]
        : undefined;
  return resolved;
}

function viewportFromInline(
  defaultName: string,
  inline: StoryViewportDefinition,
): Viewport | undefined {
  const dims = viewportDims(inline.styles);
  return dims ? { name: inline.name ?? defaultName, ...dims } : undefined;
}

function viewportDims(
  styles: StoryViewportDefinition["styles"] | undefined,
): { width: number; height: number } | undefined {
  const width = pxOf(styles?.width);
  const height = pxOf(styles?.height);
  return width !== undefined && height !== undefined ? { width, height } : undefined;
}

function pxOf(value: string | number | undefined): number | undefined {
  if (typeof value === "number") return Math.round(value);
  const bare = typeof value === "string" ? value.trim() : "";
  const match = /^(?<value>\d+(?:\.\d+)?)px$/u.exec(bare);
  return match ? Number(match[1]) : undefined;
}

function toTestEntry(entry: StorybookIndex["entries"][string]): StoryEntry {
  const test = toStoryEntry(entry);
  if (entry.parent !== undefined) test.parentId = entry.parent;
  return test;
}

function toStoryEntry(
  entry: StorybookIndex["entries"][string],
  parseDesignUrl?: DesignUrlParser,
): StoryEntry {
  const design = parseDesignUrl ? extractDesignUrl(entry.parameters, parseDesignUrl) : {};
  const story: StoryEntry = {
    id: entry.id,
    title: entry.title,
    name: entry.name,
    importPath: entry.importPath,
    tags: entry.tags,
    type: entry.type === "docs" ? "docs" : "story",
    parameters: mergeParameters(entry),
  };
  if (design.url) story.designUrl = design.url;
  if (design.invalid) story.designInvalid = design.invalid;
  return story;
}

/** Discovers stories from a built Storybook via its index file. */
export class StorybookAdapter implements StorySourceAdapter {
  readonly name = "storybook";
  readonly screenshotSelector = "#storybook-root";

  async discover(source: string, options: DiscoverOptions = {}): Promise<StoryEntry[]> {
    const index = await this.readIndex(source);
    return Object.values(index.entries)
      .filter((entry) => entry.type !== "docs" && entry.subtype !== "test")
      .map((entry) => toStoryEntry(entry, options.parseDesignUrl));
  }

  /**
   * The `.test()` entries of a Storybook 10 build (index `subtype: "test"`), which {@link discover}
   * leaves out. Empty for older Storybooks, whose index has no such entries.
   */
  async discoverTests(source: string): Promise<StoryEntry[]> {
    const index = await this.readIndex(source);
    return Object.values(index.entries)
      .filter((entry) => entry.subtype === "test" && entry.type !== "docs")
      .map((entry) => toTestEntry(entry));
  }

  // eslint-disable-next-line class-methods-use-this
  buildUrl(baseUrl: string, storyId: string, globals?: Record<string, unknown>): string {
    const url = `${baseUrl}/iframe.html?id=${encodeURIComponent(storyId)}&viewMode=story`;
    const param = globals ? buildGlobalsParam(globals) : "";
    return param === "" ? url : `${url}&globals=${encodeURIComponent(param)}`;
  }

  /**
   * Load the Vite stats dependency graph of an extracted build for affected
   * capture. Resolves `null` when the build ships no usable stats, in which
   * case the orchestrator renders every story.
   */
  // eslint-disable-next-line class-methods-use-this
  async loadDependencyGraph(source: string): Promise<DepGraph | null> {
    return await loadDepGraph(join(source, STATS_FILENAME));
  }

  // eslint-disable-next-line class-methods-use-this
  private async readIndex(source: string): Promise<StorybookIndex> {
    const candidates: string[] = ["stories.json", "index.json"];
    const results = await Promise.all(
      candidates.map(async (name) => {
        try {
          const raw = await readFile(join(source, name), "utf8");
          return JSON.parse(raw) as StorybookIndex;
        } catch {
          return null;
        }
      }),
    );
    const found = results.find((index) => index !== null);
    if (found) {
      return found;
    }
    throw new Error(`No Storybook index found in ${source}`);
  }
}
