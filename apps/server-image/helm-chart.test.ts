import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The Helm chart (#1558, #1601) renders its `config` map into the image's config file (ADR 0056), so
 * the chart's schema for it must stay the generated one and the chart must never carry a settings
 * variable.
 */
const CHART = new URL("../../deploy/helm/storyshelf/", import.meta.url);
const GENERATED = new URL("../../config/storyshelf.server.schema.json", import.meta.url);

function readJson(url: URL): Record<string, unknown> {
  return JSON.parse(readFileSync(url, "utf8")) as Record<string, unknown>;
}

describe("the Helm chart's config", () => {
  it("validates `config` with the generated config schema, key for key", () => {
    const { $schema: _draft, ...generated } = readJson(GENERATED);
    const values = readJson(new URL("values.schema.json", CHART)) as {
      properties: { config: unknown };
    };
    // On a mismatch, copy config/storyshelf.server.schema.json (without its `$schema` line) into
    // `properties.config` of deploy/helm/storyshelf/values.schema.json.
    expect(values.properties.config).toEqual(generated);
  });

  it("renders no settings as environment variables", () => {
    const deployment = readFileSync(new URL("templates/deployment.yaml", CHART), "utf8");
    const secretNames = new Set(["SHELF_SECRET", "SHELF_ADMIN_PASSWORD"]);
    const names = [...deployment.matchAll(/\bSHELF_[A-Z_]+/gu)]
      .map((match) => match[0])
      .filter((name) => !secretNames.has(name));
    expect(names).toEqual([]);
  });

  it("mounts the rendered file where the image looks for it", () => {
    const deployment = readFileSync(new URL("templates/deployment.yaml", CHART), "utf8");
    expect(deployment).toContain("mountPath: /app/config/storyshelf.server.jsonc");
  });
});
