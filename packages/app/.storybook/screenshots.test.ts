import { describe, expect, it } from "vitest";
import { baselineShot, currentShot, designShot, diffShot } from "./assets/screens.ts";
import { withFixedScreenshots } from "./screenshots.ts";

describe("withFixedScreenshots", () => {
  it("points snapshot images at their fixed screenshot and any other API image at the design one", () => {
    const html = withFixedScreenshots(
      [
        '<img src="/api/v1/projects/p/builds/b/snapshots/s/image"/>',
        '<img src="/api/v1/projects/p/builds/b/snapshots/s/diff"/>',
        '<svg><image href="/api/v1/projects/p/builds/b/snapshots/s/baseline"/></svg>',
        '<img src="/api/v1/projects/p/design/1/render"/>',
        '<img src="/assets/logo.svg"/>',
      ].join(""),
    );
    expect(html).toContain(`src="${currentShot}"`);
    expect(html).toContain(`src="${diffShot}"`);
    expect(html).toContain(`<image href="${baselineShot}"`);
    expect(html).toContain(`src="${designShot}"`);
    expect(html).toContain('src="/assets/logo.svg"');
    expect(html).not.toContain("/api/v1/");
  });
});
