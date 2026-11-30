import { SnapshotModel } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { Hono } from "hono";
import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubRunner } from "../test-runner.ts";
import { previousSnapshotId } from "./review-selection.ts";

/**
 * A swap reads the list as a summary and only the touched sections in full (#1492), so its cost
 * follows the selected component: the full list, with every snapshot's axe findings, is the page's.
 */

const T1 = "2026-01-01T00:00:00.000Z";
const PAGE = "/projects/kit/builds/b1/diff";
const FINDING = JSON.stringify(["color-contrast (serious): help [a] 1 node"]);

async function setup() {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  await db.insert(db.tables.projects, {
    id: "p1",
    name: "Kit",
    slug: "kit",
    gitDefaultBranch: "main",
    createdAt: T1,
    updatedAt: T1,
  } as Project);
  await db.insert(db.tables.builds, {
    id: "b1",
    projectId: "p1",
    gitSha: "sha-b1",
    gitBranch: "feature/y",
    status: "reviewing",
    createdAt: T1,
    updatedAt: T1,
  } as Build);
  for (const [id, title] of [
    ["a1", "Alpha"],
    ["b1", "Bravo"],
    ["c1", "Charlie"],
  ] as const) {
    objects.set(`shots/${id}.png`, Buffer.from(id));
    // oxlint-disable-next-line no-await-in-loop -- inserted in order so the list order is fixed
    await db.insert(db.tables.snapshots, {
      id,
      projectId: "p1",
      buildId: "b1",
      storyId: `${title}--${id}`,
      storyName: `Story ${id}`,
      storyTitle: title,
      viewportName: "desktop",
      browser: "chromium",
      screenshotPath: `shots/${id}.png`,
      status: "new",
      baselineId: null,
      baselineVersion: "none",
      a11yViolations: FINDING,
      createdAt: T1,
      updatedAt: T1,
    });
  }
  return createShelfApp({
    testing: { runner: stubRunner() },
    database: db,
    storage,
    logger: pino({ level: "silent" }),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loadReviewSelection", () => {
  it("reads the summary list and the touched sections' rows, never the full list", async () => {
    const app = await setup();
    const full = vi.spyOn(SnapshotModel.prototype, "listByBuild");
    const byIds = vi.spyOn(SnapshotModel.prototype, "listByIds");

    const html = await (
      await app.request(`${PAGE}?snapshot=b1`, {
        headers: {
          "HX-Request": "true",
          "HX-Target": "review-canvas",
          "HX-Current-URL": `https://shelf.test${PAGE}?snapshot=a1`,
        },
      })
    ).text();

    expect(full).not.toHaveBeenCalled();
    expect(byIds.mock.calls).toEqual([["b1", ["a1", "b1"]]]);
    // The touched sections show their findings, read in full; Charlie is not in the answer.
    expect(html.match(/data-a11y=""/gu)?.length).toBeGreaterThanOrEqual(2);
    expect(html).not.toContain('data-snapshot-id="c1"');
  });

  it("reads only the decided and the next snapshot's sections after a verdict", async () => {
    const app = await setup();
    const full = vi.spyOn(SnapshotModel.prototype, "listByBuild");
    const byIds = vi.spyOn(SnapshotModel.prototype, "listByIds");

    const response = await app.request("/api/v1/projects/kit/builds/b1/snapshots/a1/approve", {
      method: "POST",
      headers: { "HX-Request": "true", "HX-Current-URL": `https://shelf.test${PAGE}` },
    });

    expect(response.headers.get("HX-Push-Url")).toBe(`${PAGE}?snapshot=b1`);
    expect(byIds.mock.calls.at(-1)).toEqual(["b1", ["a1", "b1"]]);
    // The one full read is the approve's own; the swap that answers it reads none.
    expect(full).toHaveBeenCalledTimes(1);
  });
});

/** What `previousSnapshotId` reads from a request with these headers. */
async function read(headers: Record<string, string>): Promise<string> {
  const app = new Hono().get("/", (c) => c.text(previousSnapshotId(c) ?? "(none)"));
  return await (await app.request("/", { headers })).text();
}

describe("previousSnapshotId", () => {
  it("reads ?snapshot= from the page HTMX was on, and nothing from a bad or absent URL", async () => {
    expect(await read({ "HX-Current-URL": `https://shelf.test${PAGE}?snapshot=s9` })).toBe("s9");
    expect(await read({ "HX-Current-URL": `https://shelf.test${PAGE}` })).toBe("(none)");
    expect(await read({ "HX-Current-URL": "not a url" })).toBe("(none)");
    expect(await read({})).toBe("(none)");
  });
});
