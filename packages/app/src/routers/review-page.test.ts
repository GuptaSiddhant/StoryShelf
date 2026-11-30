import type { Build, Project } from "@storyshelf/core/schema";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { filmGroupId } from "../pages/build-diff-film.tsx";
import { stubRunner } from "../test-runner.ts";

/**
 * The review page's three answers (#1492): a click swaps the canvas and the touched filmstrip
 * sections, opening a collapsed section answers with it, and everything else gets the page.
 */

const T1 = "2026-01-01T00:00:00.000Z";
const PAGE = "/projects/kit/builds/b1/diff";
const ORIGIN = "https://shelf.test";

/** Alpha (a1, a2), Bravo (b1) and Charlie (c1), all open. */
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
  const seeds = [
    ["a1", "Alpha"],
    ["a2", "Alpha"],
    ["b1", "Bravo"],
    ["c1", "Charlie"],
  ] as const;
  for (const [id, title] of seeds) {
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

/** The headers of a click in the filmstrip while the page shows `from`. */
const clickHeaders = (from = `${PAGE}?snapshot=a1`): Record<string, string> => ({
  "HX-Request": "true",
  "HX-Target": "review-canvas",
  "HX-Current-URL": `${ORIGIN}${from}`,
});

const sectionsIn = (html: string): string[] =>
  [...html.matchAll(/<section[^>]*id="(?<id>film-group-[0-9a-f]+)"/gu)].map(
    (match) => match.groups?.["id"] ?? "",
  );

describe("a click on a snapshot", () => {
  it("swaps the canvas and the sections it left and entered, never the page", async () => {
    const app = await setup();

    const response = await app.request(`${PAGE}?snapshot=b1`, { headers: clickHeaders() });

    expect(response.status).toBe(200);
    expect(response.headers.get("Vary")).toContain("HX-Target");
    const html = await response.text();
    expect(html.startsWith('<style id="storyshelf-css">')).toBe(true);
    expect(html).toMatch(/<div[^>]*id="review-canvas"/u);
    expect(html).toMatch(/id="snapshot-heading"[^>]*>[^<]*Story b1/u);
    expect(sectionsIn(html)).toEqual([filmGroupId("Alpha"), filmGroupId("Bravo")]);
    expect(html).toMatch(/data-snapshot-id="b1"[^>]*aria-current="true"/u);
    expect(html).not.toMatch(/data-snapshot-id="a1"[^>]*aria-current/u);
    for (const absent of ["<html", 'id="review-header"', 'id="review-filmstrip"', "skip-link"]) {
      expect(html).not.toContain(absent);
    }
  });

  it("re-renders one section when the click stays in it, and reads the default selection", async () => {
    const app = await setup();

    const html = await (
      await app.request(`${PAGE}?snapshot=a2`, { headers: clickHeaders(PAGE) })
    ).text();

    expect(sectionsIn(html)).toEqual([filmGroupId("Alpha")]);
    expect(html).toMatch(/data-snapshot-id="a2"[^>]*aria-current="true"/u);
  });
});

describe("opening a collapsed filmstrip section", () => {
  it("answers with the section, expanded", async () => {
    const app = await setup();

    const response = await app.request(`${PAGE}?film=Charlie`, {
      headers: { "HX-Request": "true" },
    });

    expect(response.status).toBe(200);
    const html = await response.text();
    expect(sectionsIn(html)).toEqual([filmGroupId("Charlie")]);
    expect(html).toContain('data-snapshot-id="c1"');
    expect(html).not.toContain("hx-swap-oob");
    expect(html).not.toContain('id="review-canvas"');
  });

  it("answers 404 for a component the build does not have", async () => {
    const app = await setup();

    const response = await app.request(`${PAGE}?film=Nope`, { headers: { "HX-Request": "true" } });

    expect(response.status).toBe(404);
  });
});

describe("the full-page fallback", () => {
  const cases: [string, string, RequestInit][] = [
    ["a reload or a deep link", `${PAGE}?snapshot=b1`, {}],
    ["a section link followed without JavaScript", `${PAGE}?snapshot=b1&film=Bravo`, {}],
    ["HTMX swapping the body", `${PAGE}?snapshot=b1`, { headers: { "HX-Request": "true" } }],
    [
      "htmx restoring history it did not keep",
      `${PAGE}?snapshot=b1`,
      { headers: { ...clickHeaders(), "HX-History-Restore-Request": "true" } },
    ],
  ];

  it.each(cases)(
    "answers %s with the whole page on the same snapshot",
    async (_label, path, init) => {
      const app = await setup();

      const html = await (await app.request(path, init)).text();

      expect(html).toContain("<html");
      expect(html).toMatch(/id="snapshot-heading"[^>]*>[^<]*Story b1/u);
      expect(html).toContain('id="review-filmstrip"');
      expect(html).toContain('id="review-header"');
    },
  );
});
