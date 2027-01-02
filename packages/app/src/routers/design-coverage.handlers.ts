import { parseDesignUrl } from "@storyshelf/core/adapter/design";
import type { CatalogEntry } from "@storyshelf/core/catalog";
import type { BuildSummary } from "@storyshelf/core/models";
import type { SnapshotSummary } from "@storyshelf/core/models";
import {
  BaselineModel,
  DesignCredentialModel,
  DesignModel,
  designDrift,
  normalizeImportPath,
  resolveDesigns,
  type DesignDrift,
} from "@storyshelf/core/models";
import type { Baseline, DesignNode, Project } from "@storyshelf/core/schema";
import { credentialKeys } from "../credential-keys.ts";
import type {
  CoverageComponent,
  CoverageLink,
  DesignCoverageData,
} from "../pages/design-coverage.tsx";
import { groupLibrary } from "../pages/library-model.ts";
import { getStore, testingEnabled } from "../store.ts";
import { viewerIdOf } from "./design-connect.handlers.ts";
import { nodeModel, providerNameFor } from "./design.handlers.ts";

/** The part of a catalog entry that places a story in its file. */
type StoryFile = Pick<CatalogEntry, "id" | "importPath">;

/** Order of severity when a component links several designs: the worst one speaks for it. */
const SEVERITY: readonly DesignDrift[] = ["deleted", "stale", "unknown", "current"];

/** Coverage of a build's components: what lacks a design link, what drifted, and what is in sync. */
export async function coverageOf(
  project: Project,
  build: BuildSummary,
  entries: readonly CatalogEntry[],
  snapshots: readonly SnapshotSummary[],
): Promise<DesignCoverageData> {
  const { db, design } = getStore();
  const manual = await new DesignModel(db, design).componentLinks(project.id);
  const resolutions = resolveDesigns(manual, snapshots);
  const components = groupLibrary(entries).filter((group) => group.importPath !== "");
  const urls = [...new Set([...resolutions.values()].flatMap((resolution) => resolution.urls))];
  const [cached, withToken] = await Promise.all([
    nodeModel()
      .cachedFor(project.id, urls, viewerIdOf())
      .catch(() => new Map<string, DesignNode>()),
    providersWithToken(project, urls),
  ]);
  const baselines = await approvedVersions(project, entries);
  const rows = components.map((group) => {
    const key = normalizeImportPath(group.importPath);
    const baseline = baselines.get(key) ?? null;
    const links = (resolutions.get(key)?.urls ?? []).map((url): CoverageLink =>
      linkOf(url, cached.get(url), baseline, withToken),
    );
    return {
      title: group.title,
      importPath: group.importPath,
      stories: group.stories.length,
      links,
    };
  });
  return {
    ...summarize(project, build, rows, urls, withToken),
    lastChecked: newestFetch(urls.flatMap((url) => cached.get(url)?.fetchedAt ?? [])),
    storyLinksRead: testingEnabled(),
  };
}

function linkOf(
  url: string,
  node: DesignNode | undefined,
  baseline: string | null,
  withToken: ReadonlySet<string>,
): CoverageLink {
  const kind = parseDesignUrl(getStore().design, url)?.provider.metadata.kind ?? "";
  // Without a project token nothing says whether the design changed, whatever a member's own
  // connection cached: report it as unknown rather than guess.
  const drift = withToken.has(kind) ? designDrift(node, baseline) : "unknown";
  return {
    url,
    providerName: providerNameFor(url),
    name: node?.name ?? null,
    drift,
    changedAt: node?.lastModified ?? null,
  };
}

/**
 * How far each component's approval reaches: the OLDEST `updatedAt` among the current
 * default-branch baselines of its stories (every viewport and browser), by normalized story file.
 * A design edited after any of those screenshots was approved has drifted from it, so the oldest
 * decides. A snapshot's own `baselineVersion` is the baseline it was diffed against, which
 * promotion has since replaced. Without testing there are no baselines to compare with.
 */
async function approvedVersions(
  project: Project,
  entries: readonly StoryFile[],
): Promise<Map<string, string>> {
  if (!testingEnabled()) return new Map();
  const baselines = await new BaselineModel(getStore().db).list(project.id);
  return oldestPerFile(
    baselines.filter((baseline) => baseline.branch === project.gitDefaultBranch),
    entries,
  );
}

/** The oldest `updatedAt` of the given baselines, by the normalized story file of their story. */
function oldestPerFile(
  baselines: readonly Baseline[],
  entries: readonly StoryFile[],
): Map<string, string> {
  const fileOf = new Map(
    entries.map((entry) => [entry.id, normalizeImportPath(entry.importPath)] as const),
  );
  const oldest = new Map<string, string>();
  for (const baseline of baselines) {
    const key = fileOf.get(baseline.storyId);
    const known = key === undefined ? undefined : oldest.get(key);
    if (key !== undefined && (known === undefined || baseline.updatedAt < known)) {
      oldest.set(key, baseline.updatedAt);
    }
  }
  return oldest;
}

/** Provider kinds, among those the links use, that the project has a token for. */
async function providersWithToken(project: Project, urls: readonly string[]): Promise<Set<string>> {
  const credentials = new DesignCredentialModel(getStore().db, credentialKeys(getStore().config));
  const kinds = new Set(
    urls.flatMap((url) => parseDesignUrl(getStore().design, url)?.provider.metadata.kind ?? []),
  );
  const have = await Promise.all(
    [...kinds].map(async (kind) => ((await credentials.info(project.id, kind)) ? kind : null)),
  );
  return new Set(have.flatMap((kind) => (kind === null ? [] : [kind])));
}

/** The most recent time any of the linked designs' metadata was fetched, or null when none was. */
function newestFetch(times: readonly string[]): string | null {
  return times.toSorted().at(-1) ?? null;
}

/** The newest `changedAt` among a component's drifted links (0 when none is known). */
function changedMs(component: CoverageComponent): number {
  const times = component.links.flatMap((link) =>
    link.changedAt ? [Date.parse(link.changedAt)] : [],
  );
  return Math.max(0, ...times.filter((time) => Number.isFinite(time)));
}

const deletedFirst = (row: CoverageComponent): number => (worst(row.links) === "deleted" ? 0 : 1);

/** Deleted designs first, then the most recently changed. */
function byUrgency(a: CoverageComponent, b: CoverageComponent): number {
  return deletedFirst(a) - deletedFirst(b) || changedMs(b) - changedMs(a);
}

function worst(links: readonly CoverageLink[]): DesignDrift {
  return SEVERITY.find((drift) => links.some((link) => link.drift === drift)) ?? "unknown";
}

function summarize(
  project: Project,
  build: BuildSummary,
  rows: readonly CoverageComponent[],
  urls: readonly string[],
  withToken: ReadonlySet<string>,
): Omit<DesignCoverageData, "storyLinksRead" | "lastChecked"> {
  const linked = rows.filter((row) => row.links.length > 0);
  const kinds = [...new Set(urls.map((url) => parseDesignUrl(getStore().design, url)?.provider))];
  return {
    project,
    build,
    unlinked: rows
      .filter((row) => row.links.length === 0)
      .toSorted((a, b) => a.importPath.localeCompare(b.importPath)),
    drifted: linked
      .filter((row) => ["deleted", "stale"].includes(worst(row.links)))
      .toSorted(byUrgency),
    current: linked.filter((row) => worst(row.links) === "current").length,
    unknown: linked.filter((row) => worst(row.links) === "unknown").length,
    withoutToken: kinds.flatMap((provider) =>
      provider && !withToken.has(provider.metadata.kind) ? [provider.metadata.name] : [],
    ),
  };
}

/**
 * The design drift of each story file of a build, worst link first, for the files that link a
 * design (a file with none is absent). Reads stored nodes only; never calls a provider.
 */
export async function driftByFile(
  project: Project,
  snapshots: readonly SnapshotSummary[],
): Promise<Map<string, DesignDrift>> {
  const { db, design } = getStore();
  const manual = await new DesignModel(db, design).componentLinks(project.id);
  const resolutions = resolveDesigns(manual, snapshots);
  const urls = [...new Set([...resolutions.values()].flatMap((resolution) => resolution.urls))];
  if (urls.length === 0) return new Map();
  const [cached, withToken] = await Promise.all([
    nodeModel()
      .cachedFor(project.id, urls, viewerIdOf())
      .catch(() => new Map<string, DesignNode>()),
    providersWithToken(project, urls),
  ]);
  const files = snapshots.flatMap((snap) =>
    snap.storyImportPath ? [{ id: snap.storyId, importPath: snap.storyImportPath }] : [],
  );
  const baselines = await approvedVersions(project, files);
  return new Map(
    [...resolutions].map(([file, resolution]) => [
      file,
      worst(
        resolution.urls.map((url) =>
          linkOf(url, cached.get(url), baselines.get(file) ?? null, withToken),
        ),
      ),
    ]),
  );
}
