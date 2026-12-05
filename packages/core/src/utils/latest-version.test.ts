import { describe, expect, it, vi } from "vitest";
import {
  RELEASE_CACHE_MS,
  createReleaseWatch,
  parsePublished,
  releaseStatus,
  type PublishedReleases,
} from "./latest-version.ts";

const PUBLISHED: PublishedReleases = {
  latest: "0.16.1",
  versions: ["0.14.0", "0.15.0", "0.15.1", "0.16.0", "0.16.1"],
};

describe("parsePublished", () => {
  it("keeps stable versions, sorted, and the latest tag", () => {
    const body = {
      "dist-tags": { latest: "0.10.0" },
      versions: { "0.10.0": {}, "0.9.0": {}, "0.10.1-beta.1": {}, "0.2.0": {} },
    };
    expect(parsePublished(body)).toEqual({
      latest: "0.10.0",
      versions: ["0.2.0", "0.9.0", "0.10.0"],
    });
  });

  it("refuses a malformed answer", () => {
    expect(parsePublished(null)).toBeNull();
    expect(parsePublished({ versions: {} })).toBeNull();
    expect(parsePublished({ "dist-tags": { latest: "next" }, versions: {} })).toBeNull();
    expect(parsePublished({ "dist-tags": { latest: "1.0.0" } })).toBeNull();
  });
});

describe("releaseStatus", () => {
  it("is current on the latest", () => {
    expect(releaseStatus("0.16.1", PUBLISHED)).toMatchObject({ state: "current", newer: [] });
  });

  it("counts a patch behind as no minor behind", () => {
    expect(releaseStatus("0.16.0", PUBLISHED)).toEqual({
      state: "behind",
      latest: "0.16.1",
      newer: ["0.16.1"],
      minorsBehind: 0,
    });
  });

  it("counts the minor lines ahead, ignoring its own", () => {
    expect(releaseStatus("0.15.0", PUBLISHED)).toMatchObject({
      state: "behind",
      newer: ["0.15.1", "0.16.0", "0.16.1"],
      minorsBehind: 1,
    });
    expect(releaseStatus("0.14.0", PUBLISHED)).toMatchObject({ minorsBehind: 2 });
  });

  it("is unknown for a source run or a prerelease build", () => {
    expect(releaseStatus("0.0.0", PUBLISHED)).toEqual({
      state: "unknown",
      reason: "not-a-release",
    });
    expect(releaseStatus("dev", PUBLISHED)).toMatchObject({ state: "unknown" });
  });
});

describe("createReleaseWatch", () => {
  it("never calls out when the setting is off", async () => {
    const fetcher = vi.fn(async () => PUBLISHED);
    const watch = createReleaseWatch({ enabled: () => false, fetcher });
    expect(await watch.status("0.15.0")).toEqual({ state: "unknown", reason: "off" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("looks up once a day, sharing concurrent calls", async () => {
    let time = 1000;
    const fetcher = vi.fn(async () => PUBLISHED);
    const watch = createReleaseWatch({ enabled: () => true, fetcher, now: () => time });
    await Promise.all([watch.status("0.15.0"), watch.status("0.15.0")]);
    time += RELEASE_CACHE_MS - 1;
    await watch.status("0.15.0");
    expect(fetcher).toHaveBeenCalledTimes(1);
    time += 2;
    await watch.status("0.15.0");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("reads a failed lookup as unknown and does not retry within the day", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("offline");
    });
    const watch = createReleaseWatch({ enabled: () => true, fetcher });
    expect(await watch.status("0.15.0")).toEqual({ state: "unknown", reason: "unavailable" });
    await watch.status("0.15.0");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("reads an unparseable answer as unknown", async () => {
    const watch = createReleaseWatch({ enabled: () => true, fetcher: async () => null });
    expect(await watch.status("0.15.0")).toMatchObject({ state: "unknown", reason: "unavailable" });
  });

  it("does not call out for a source run or a prerelease", async () => {
    const fetcher = vi.fn(async () => PUBLISHED);
    const watch = createReleaseWatch({ enabled: () => true, fetcher });
    expect(await watch.status("0.0.0")).toEqual({ state: "unknown", reason: "not-a-release" });
    expect(await watch.status("0.16.0-beta.1")).toEqual({
      state: "unknown",
      reason: "not-a-release",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
