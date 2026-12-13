import { describe, expect, it } from "vitest";
import { apiDocsBody, SWAGGER_UI_ASSETS, SWAGGER_UI_VERSION } from "./api-docs-page.ts";

describe("the API docs page", () => {
  it("pins an exact swagger-ui-dist version", () => {
    expect(SWAGGER_UI_VERSION).toMatch(/^\d+\.\d+\.\d+$/u);
    for (const asset of Object.values(SWAGGER_UI_ASSETS)) {
      expect(asset.url).toContain(`/swagger-ui-dist@${SWAGGER_UI_VERSION}/`);
      expect(asset.integrity).toMatch(/^sha384-[\d+/A-Za-z]{64}$/u);
    }
  });

  it("loads every external asset with its integrity hash and crossorigin", () => {
    const body = apiDocsBody("/api/v1/openapi.json");
    const tags = body.match(/<(?:script|link)\b[^>]*(?:src|href)="https:[^>]*>/gu) ?? [];
    expect(tags).toHaveLength(2);
    for (const tag of tags) {
      expect(tag).toMatch(/ integrity="sha384-[^"]+"/u);
      expect(tag).toContain(' crossorigin="anonymous"');
    }
    expect(body).toContain('url: "/api/v1/openapi.json"');
  });
});
