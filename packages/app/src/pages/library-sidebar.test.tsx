import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  anchorIds,
  rowLabel,
  sidebarSections,
  slugifyTitle,
  type LibraryGroup,
} from "./library-model.ts";
import { LibrarySidebar } from "./library-sidebar.tsx";

function group(title: string): LibraryGroup {
  return { title, importPath: "", stories: [], docs: [], tags: [] };
}

describe("slugifyTitle", () => {
  it("lowercases and joins path segments with dashes", () => {
    expect(slugifyTitle("UI/Button Group")).toBe("ui-button-group");
  });
  it("trims separators and falls back for an empty slug", () => {
    expect(slugifyTitle("/Card/")).toBe("card");
    expect(slugifyTitle("///")).toBe("component");
  });
});

describe("anchorIds", () => {
  it("de-duplicates titles that slugify alike", () => {
    const ids = anchorIds([group("UI/Button"), group("UI Button"), group("ui-button")]);
    expect([...ids.values()]).toEqual([
      "library-ui-button",
      "library-ui-button-2",
      "library-ui-button-3",
    ]);
  });
});

describe("sidebarSections", () => {
  it("groups titles under their first path segment in first-seen order", () => {
    const sections = sidebarSections([group("UI/Button"), group("Pages/Home"), group("UI/Card")]);
    expect(sections.map((s) => [s.heading, s.groups.map((g) => g.title)])).toEqual([
      ["UI", ["UI/Button", "UI/Card"]],
      ["Pages", ["Pages/Home"]],
    ]);
  });
  it("keeps a single-segment title as its own section", () => {
    expect(sidebarSections([group("Intro")])[0]?.heading).toBe("Intro");
  });
});

describe("rowLabel", () => {
  it("drops the section prefix", () => {
    expect(rowLabel("UI/Button", false)).toBe("Button");
    expect(rowLabel("UI/Forms/Field", false)).toBe("Forms/Field");
  });
  it("keeps the whole title for a bare row or a title that is only its section", () => {
    expect(rowLabel("Intro", true)).toBe("Intro");
    expect(rowLabel("UI", false)).toBe("UI");
  });
});

describe("LibrarySidebar", () => {
  const groups = [group("UI/Button"), group("UI/Card"), group("Intro")];
  const html = async (): Promise<string> => {
    const app = new Hono();
    app.get("/", (c) =>
      c.html(
        LibrarySidebar({
          groups,
          hrefOf: (g) => (g.title === "UI/Button" ? "/projects/p/components/button" : undefined),
        }) as never,
      ),
    );
    return await (await app.request("/")).text();
  };

  it("is a labelled nav with its own filter scope and empty line", async () => {
    const out = await html();
    expect(out).toContain('aria-label="Components"');
    expect(out).toContain("data-filter-scope");
    expect(out).toContain("data-filter-empty");
  });

  it("links each row to its card anchor and opens the component page only when it has one", async () => {
    const out = await html();
    expect(out).toContain('href="#library-ui-button"');
    expect(out).toContain('href="#library-ui-card"');
    expect(out).toContain('href="#library-intro"');
    expect(out).toContain('href="/projects/p/components/button"');
    expect(out.match(/Open .* component page/gu)?.length).toBe(1);
  });

  it("groups rows under their first segment and keeps a lone title bare", async () => {
    const out = await html();
    expect(out.match(/data-filter-group/gu)?.length).toBe(1);
    expect(out).toContain('data-filter-text="Intro"');
  });
});
