import { describe, expect, it } from "vitest";
import { collapseReleases } from "../scripts/changelog-details.mjs";

const sample = [
  "Intro text.",
  "",
  "## 0.2.0 (2026-12-05)",
  "",
  "### Added",
  "",
  "- a thing",
  "",
  "```md",
  "## not a release",
  "```",
  "",
  "## 0.1.0 (2026-12-01)",
  "",
  "### Fixed",
  "",
  "- a bug",
  "",
].join("\n");

describe("collapseReleases", () => {
  const out = collapseReleases(sample);

  it("wraps every release in a closed details with its heading in the summary", () => {
    expect(out.match(/<details class="changelog-release">/gu)).toHaveLength(2);
    expect(out).not.toMatch(/<details[^>]* open/u);
    expect(out).toContain("<summary>\n\n## 0.2.0 (2026-12-05)\n\n</summary>");
    expect(out).toContain("<summary>\n\n## 0.1.0 (2026-12-01)\n\n</summary>");
  });

  it("keeps the intro outside and ignores headings in code fences", () => {
    expect(out.startsWith("Intro text.")).toBe(true);
    expect(out.indexOf("Intro text.")).toBeLessThan(out.indexOf("<details"));
    expect(out).toContain("## not a release\n```");
    expect(out.match(/<\/details>/gu)).toHaveLength(2);
  });

  it("opens the release a fragment points at", () => {
    expect(out).toContain("hashchange");
  });
});
