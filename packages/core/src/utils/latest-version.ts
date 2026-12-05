/**
 * The latest published release of `@storyshelf/app`, for the admin Server tab and Overview (#1525).
 * Opt-out (`updateCheck.enabled`, `SHELF_UPDATE_CHECK=false`) for air-gapped installs, cached for a day, failing quietly:
 * a lookup that is off or fails reads as "unknown", never an error. The request carries no instance
 * id and no origin, only the package name in the URL.
 */
import { httpJson } from "@storyshelf/common/http";

/** The npm registry's abbreviated metadata for the app package: dist-tags and version keys only. */
export const RELEASES_URL = "https://registry.npmjs.org/@storyshelf%2Fapp";

/** The lookup runs at most once per this long, a failure included. */
export const RELEASE_CACHE_MS = 24 * 60 * 60 * 1000;

const REQUEST_TIMEOUT_MS = 3000;

/** The published stable releases, oldest first, and the one tagged `latest`. */
export interface PublishedReleases {
  latest: string;
  /** Stable `major.minor.patch` versions, ascending. */
  versions: readonly string[];
}

/** What the admin pages show about the running version. */
export type ReleaseStatus =
  | { state: "unknown"; reason: "off" | "unavailable" | "not-a-release" }
  | { state: "current"; latest: string; newer: readonly []; minorsBehind: 0 }
  | {
      state: "behind";
      latest: string;
      /** Published releases newer than the running one, ascending. */
      newer: readonly string[];
      /** Distinct newer `major.minor` lines: one is "a minor behind", a patch alone is 0. */
      minorsBehind: number;
    };

type Triple = readonly [number, number, number];

const STABLE = /^(?<a>\d+)\.(?<b>\d+)\.(?<c>\d+)$/u;

/** `[major, minor, patch]` of a stable version, or `null` (prereleases and junk). */
function parseStable(version: string): Triple | null {
  const groups = STABLE.exec(version)?.groups;
  if (groups === undefined) return null;
  return [Number(groups["a"]), Number(groups["b"]), Number(groups["c"])];
}

function compare(left: Triple, right: Triple): number {
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

/** Whether `running` is a published-style release: stable `x.y.z`, and not the `0.0.0` of a source run. */
function isRelease(running: string): boolean {
  return running !== "0.0.0" && parseStable(running) !== null;
}

/** Reduce the registry's answer to its stable versions and its `latest` tag, or `null` if malformed. */
export function parsePublished(body: unknown): PublishedReleases | null {
  const record = body as { "dist-tags"?: { latest?: unknown }; versions?: unknown } | null;
  const latest = record?.["dist-tags"]?.latest;
  const keys = typeof record?.versions === "object" && record.versions ? record.versions : null;
  if (typeof latest !== "string" || parseStable(latest) === null || keys === null) return null;
  const versions = Object.keys(keys)
    .flatMap((version) => {
      const triple = parseStable(version);
      return triple === null ? [] : [{ version, triple }];
    })
    .toSorted((a, b) => compare(a.triple, b.triple))
    .map(({ version }) => version);
  return { latest, versions };
}

/** Compare the running release with the published ones. */
export function releaseStatus(running: string, published: PublishedReleases): ReleaseStatus {
  const own = parseStable(running);
  if (own === null || !isRelease(running)) return { state: "unknown", reason: "not-a-release" };
  const newer = published.versions.filter((version) => {
    const triple = parseStable(version);
    return triple !== null && compare(triple, own) > 0;
  });
  const lines = new Set(newer.map((version) => version.split(".").slice(0, 2).join(".")));
  const ownLine = `${own[0]}.${own[1]}`;
  lines.delete(ownLine);
  if (newer.length === 0)
    return { state: "current", latest: published.latest, newer: [], minorsBehind: 0 };
  return { state: "behind", latest: published.latest, newer, minorsBehind: lines.size };
}

/** Fetches the published releases; `null` when it cannot. Replaceable in tests. */
export type ReleaseFetcher = () => Promise<PublishedReleases | null>;

async function fetchPublished(): Promise<PublishedReleases | null> {
  try {
    const body = await httpJson<unknown>(RELEASES_URL, {
      headers: { accept: "application/vnd.npm.install-v1+json" },
      timeoutMs: REQUEST_TIMEOUT_MS,
      retries: 1,
    });
    return parsePublished(body);
  } catch {
    return null;
  }
}

/** Options of {@link createReleaseWatch}. */
export interface ReleaseWatchOptions {
  /** Whether the lookup is on (`config.updateCheck !== false`); read on every call. */
  enabled: () => boolean;
  fetcher?: ReleaseFetcher;
  now?: () => number;
}

/** Reads the published releases at most once a day and compares the running version with them. */
export interface ReleaseWatch {
  status: (running: string) => Promise<ReleaseStatus>;
}

/** One cached lookup per server: the answer, or its failure, is kept for {@link RELEASE_CACHE_MS}. */
export function createReleaseWatch(options: ReleaseWatchOptions): ReleaseWatch {
  const fetcher = options.fetcher ?? fetchPublished;
  const now = options.now ?? Date.now;
  let cached: { at: number; value: PublishedReleases | null } | undefined;
  let inflight: Promise<PublishedReleases | null> | undefined;

  async function load(): Promise<PublishedReleases | null> {
    if (cached !== undefined && now() - cached.at < RELEASE_CACHE_MS) return cached.value;
    inflight ??= fetcher()
      .catch(() => null)
      .then((value) => {
        cached = { at: now(), value };
        return value;
      })
      .finally(() => {
        inflight = undefined;
      });
    return await inflight;
  }

  return {
    async status(running) {
      if (!options.enabled()) return { state: "unknown", reason: "off" };
      // A source run or odd build has nothing to compare, so it never calls out (and tests stay hermetic).
      if (!isRelease(running)) return { state: "unknown", reason: "not-a-release" };
      const published = await load();
      return published === null
        ? { state: "unknown", reason: "unavailable" }
        : releaseStatus(running, published);
    },
  };
}
