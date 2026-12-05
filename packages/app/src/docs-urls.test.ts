import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  API_DOCS_URL,
  DOCS_HOME_URL,
  docsUrl,
  REMOTE_BROWSERS_GUIDE,
  reportProblemUrl,
  whatsNewUrl,
} from "./docs-urls.ts";

const srcDir = `${import.meta.dirname}/`;

/** The docs site's host is written only in `docs-urls.ts` (the scaffolder depends on nothing). */
const OWNER = "docs-urls.ts";

async function sourceFiles(): Promise<string[]> {
  const entries = await readdir(srcDir, { recursive: true });
  return entries
    .filter((entry) => /\.tsx?$/u.test(entry) && !/\.(?:test|stories)\.tsx?$/u.test(entry))
    .toSorted();
}

describe("docs-site links have one owner", () => {
  it("writes the docs host nowhere else in the app's source", async () => {
    const files = (await sourceFiles()).filter((file) => file !== OWNER);
    const sources = await Promise.all(
      files.map(async (file) => ({ file, source: await readFile(`${srcDir}${file}`, "utf8") })),
    );
    const offenders = sources
      .filter(({ source }) => source.includes("storyshelf.js.org"))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it("builds every link from the one site address", () => {
    expect(docsUrl()).toBe("https://storyshelf.js.org/");
    expect(docsUrl("/guides/api/")).toBe("https://storyshelf.js.org/guides/api/");
    expect(DOCS_HOME_URL).toBe(docsUrl());
    expect(API_DOCS_URL).toBe("https://storyshelf.js.org/guides/api/");
    expect(REMOTE_BROWSERS_GUIDE).toBe("https://storyshelf.js.org/guides/remote-browsers/");
  });

  it("anchors the changelog at the running version, whatever its text", () => {
    expect(whatsNewUrl("0.16.2")).toBe("https://storyshelf.js.org/changelog/#v0.16.2");
    expect(whatsNewUrl("1.0.0<script>")).toBe("https://storyshelf.js.org/changelog/#v1.0.0script");
  });

  it("prefills the version and nothing about the instance", () => {
    const url = new URL(reportProblemUrl("0.16.2"));
    expect(url.origin + url.pathname).toBe(
      "https://github.com/GuptaSiddhant/StoryShelf/issues/new",
    );
    expect([...url.searchParams.keys()]).toEqual(["body"]);
    expect(url.searchParams.get("body")).toContain("StoryShelf version: 0.16.2");
  });
});
