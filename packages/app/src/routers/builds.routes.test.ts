import { describe, expect, it } from "vitest";
import * as routes from "./builds.routes.ts";

describe("build route definitions", () => {
  it("keep each endpoint's method and path", () => {
    const table = Object.values(routes).map(({ method, path }) => `${method} ${path}`);
    const base = "/api/v1/projects/{slug}/builds";
    expect(table.toSorted()).toEqual(
      [
        `get ${base}`,
        `post ${base}`,
        `put ${base}/{buildId}/zip`,
        `post ${base}/{buildId}/dedup`,
        `post ${base}/{buildId}/content`,
        `post ${base}/{buildId}/manifest`,
        `post ${base}/{buildId}/affected`,
        `post ${base}/{buildId}/usage`,
        `get ${base}/{buildId}`,
        `post ${base}/{buildId}/retry`,
        `delete ${base}/{buildId}`,
      ].toSorted(),
    );
  });
});
