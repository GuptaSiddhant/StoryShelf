import { describe, expect, it } from "vitest";
import schema from "../../../../config/storyshelf.server.schema.json" with { type: "json" };
import type { Answers } from "./answers.ts";
import { generateServerConfig, serverSchemaUrl } from "./server-config.ts";

function answers(overrides: Partial<Answers> = {}): Answers {
  return {
    name: "shelf",
    database: "sqlite",
    storage: "local",
    auth: "password",
    docker: false,
    ...overrides,
  } as Answers;
}

describe("serverSchemaUrl", () => {
  it("names the schema of a release's minor version", () => {
    expect(serverSchemaUrl("0.19.3")).toBe("https://storyshelf.dev/schema/server/0.19.json");
    expect(serverSchemaUrl("1.2.0-rc.1")).toBe("https://storyshelf.dev/schema/server/1.2.json");
  });
});

describe("generateServerConfig", () => {
  it("starts with a $schema line and sets the public URL when sign-in is on", () => {
    const text = generateServerConfig(answers());
    expect(text).toMatch(
      /"\$schema": "https:\/\/storyshelf\.dev\/schema\/server\/\d+\.\d+\.json"/u,
    );
    expect(text).toContain('"publicBaseUrl": "http://localhost:3000"');
    expect(text).not.toMatch(/"\w*(?:password|secret|token)\w*"\s*:/iu);
  });

  it("leaves the public URL out without sign-in", () => {
    expect(generateServerConfig(answers({ auth: "none" }))).not.toContain("publicBaseUrl");
  });

  it.each(["password", "none", "oauth"] as const)(
    "uses only keys of the generated server config schema (auth %s)",
    (auth) => {
      const lines = generateServerConfig(answers({ auth })).split("\n");
      const json = lines.filter((line) => !line.trim().startsWith("//")).join("\n");
      const keys = Object.keys(
        JSON.parse(json.replaceAll(/,(?<tail>\s*\})/gu, "$<tail>")) as object,
      );
      expect(keys.length).toBeGreaterThan(1);
      for (const key of keys) {
        expect(Object.keys(schema.properties)).toContain(key);
      }
    },
  );
});
