import type { Build, Project, Snapshot } from "@storyshelf/core/schema";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  FILMSTRIP_EAGER_ITEMS,
  FilmSection,
  filmGroupId,
  filmSections,
  isMultiBrowser,
  sectionOf,
  sectionSnapshotIds,
} from "./build-diff-film.tsx";
import { DiffNav, FilmCounters } from "./build-diff-nav.tsx";

const project = { slug: "kit" } as Project;
const build = { id: "b1" } as Build;

/** A snapshot of `title` / `name`, open unless `status` says otherwise. */
function snap(
  id: string,
  title: string,
  status = "changed",
  extra: Partial<Snapshot> = {},
): Snapshot {
  return {
    id,
    storyId: `${title}--${id}`,
    storyName: `Story ${id}`,
    storyTitle: title,
    viewportName: "desktop",
    browser: "chromium",
    status,
    ...extra,
  } as unknown as Snapshot;
}

async function html(node: unknown): Promise<string> {
  const app = new Hono().get("/", (c): Response | Promise<Response> => c.html(node as string));
  return await (await app.request("/")).text();
}

const LIST = [
  snap("a1", "Alpha"),
  snap("a2", "Alpha", "approved"),
  snap("b1", "Bravo", "unchanged", {
    a11yViolations: JSON.stringify(["color-contrast (serious): help [a] 1 node"]),
  }),
];

describe("filmstrip sections", () => {
  it("names a section by a stable id that any title is safe in", () => {
    expect(filmGroupId("Components/Button")).toMatch(/^film-group-[0-9a-f]+$/u);
    expect(filmGroupId("Components/Button")).toBe(filmGroupId("Components/Button"));
    expect(filmGroupId("Components/Button")).not.toBe(filmGroupId("Components/Card"));
  });

  it("groups per component in list order and finds a snapshot's section and its ids", () => {
    const sections = filmSections(LIST);
    expect(sections.map((section) => section.title)).toEqual(["Alpha", "Bravo"]);
    expect(sectionOf(sections, "b1")?.title).toBe("Bravo");
    expect(sectionOf(sections, "nope")).toBeUndefined();
    expect(sectionSnapshotIds([sections[0], undefined])).toEqual(["a1", "a2"]);
    expect(isMultiBrowser(LIST)).toBe(false);
    expect(isMultiBrowser([...LIST, snap("f1", "Alpha", "new", { browser: "firefox" })])).toBe(
      true,
    );
  });

  it("renders an expanded section with its items and its filter flags", async () => {
    const [alpha] = filmSections(LIST);
    const ctx = { project, build, selectedId: "a1", multiBrowser: false };
    const out = await html(alpha ? <FilmSection ctx={ctx} section={alpha} expanded oob /> : null);
    expect(out).toMatch(/<section[^>]*id="film-group-[0-9a-f]+"[^>]*hx-swap-oob="true"/u);
    expect(out).toContain('data-open=""');
    expect(out).toContain('data-done=""');
    expect(out).not.toContain("data-a11y");
    expect(out).toMatch(/data-snapshot-id="a1"[^>]*aria-current="true"/u);
    expect(out).toContain('hx-target="#review-canvas"');
    expect(out).toContain('hx-swap="outerHTML"');
  });

  it("renders a collapsed section as a link that opens it in place, or loads it without JS", async () => {
    const [, bravo] = filmSections(LIST);
    const ctx = { project, build, multiBrowser: false };
    const out = await html(
      bravo ? <FilmSection ctx={ctx} section={bravo} expanded={false} /> : null,
    );
    expect(out).not.toContain("data-snapshot-link");
    expect(out).toContain('data-a11y=""');
    expect(out).toContain('href="/projects/kit/builds/b1/diff?snapshot=b1"');
    expect(out).toContain('hx-get="/projects/kit/builds/b1/diff?film=Bravo"');
    expect(out).toContain(`hx-target="#${filmGroupId("Bravo")}"`);
    expect(out).toContain('aria-expanded="false"');
  });
});

describe("the filmstrip", () => {
  it("renders every section expanded on a build within the eager limit", async () => {
    const out = await html(
      <DiffNav project={project} build={build} snapshots={LIST} selectedId="a1" />,
    );
    expect(out).not.toContain("data-film-expand");
    expect(out.match(/data-snapshot-link="true"/gu)).toHaveLength(3);
  });

  it("expands only the selected snapshot's section past the eager limit", async () => {
    const many = Array.from({ length: FILMSTRIP_EAGER_ITEMS + 1 }, (_unused, index) =>
      snap(`s${index}`, `Component ${Math.floor(index / 10)}`),
    );
    const out = await html(
      <DiffNav project={project} build={build} snapshots={many} selectedId="s42" />,
    );
    expect(out.match(/data-snapshot-link="true"/gu)).toHaveLength(10);
    expect(out).toMatch(/data-snapshot-id="s42"[^>]*aria-current="true"/u);
    expect(out.match(/data-film-expand/gu)).toHaveLength(15);
  });

  it("swaps the counts a decision changes by their text, leaving the chips' state alone", async () => {
    const out = await html(<FilmCounters snapshots={LIST} />);
    expect(out).toMatch(/<label[^>]*id="film-toggle-label"[^>]*hx-swap-oob="true"/u);
    expect(out).toContain("Snapshots · 1 to review");
    expect(out).toContain('[data-view-value=review]">Needs review 1</span>');
    expect(out).toContain('[data-view-value=done]">Done 1</span>');
  });
});
