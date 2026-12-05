import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  serverConfigJsonSchema,
  SERVER_CONFIG_SCHEMA_PATH,
  type JsonSchema,
} from "./json-schema.ts";
import { FILE_SETTINGS, SERVER_SETTINGS } from "./registry.ts";

const ROOT = join(import.meta.dirname, "../../../..");
const REGENERATE = "nub packages/core/scripts/server-config-schema.ts";

/** ADR 0056, decision 4: a key named like this is refused in the file. */
const SECRET_SHAPED = /(?:password|secret|token|privatekey)$/iu;

/** Every property name in the schema, at any depth. */
function propertyNames(node: JsonSchema): string[] {
  const properties = (node["properties"] ?? {}) as Record<string, JsonSchema>;
  const names: string[] = [];
  for (const [name, child] of Object.entries(properties)) {
    const item = (child["items"] ?? child) as JsonSchema;
    names.push(name, ...propertyNames(item));
  }
  return names;
}

/** The object node under `node` at one key path segment; `name[]` steps into the list's item. */
function stepInto(node: JsonSchema | undefined, segment: string): JsonSchema | undefined {
  const properties = node?.["properties"] as Record<string, JsonSchema> | undefined;
  if (!segment.endsWith("[]")) {
    return properties?.[segment];
  }
  return properties?.[segment.slice(0, -2)]?.["items"] as JsonSchema | undefined;
}

/** The node at a key path, or undefined. */
function nodeAt(schema: JsonSchema, key: string): JsonSchema | undefined {
  let node: JsonSchema | undefined = schema;
  for (const segment of key.split(".")) {
    node = stepInto(node, segment);
  }
  return node;
}

describe("the config file's JSON Schema", () => {
  const generated = serverConfigJsonSchema();

  it(`matches the committed ${SERVER_CONFIG_SCHEMA_PATH}`, () => {
    const committed: unknown = JSON.parse(
      readFileSync(join(ROOT, SERVER_CONFIG_SCHEMA_PATH), "utf8"),
    );
    expect(
      committed,
      `${SERVER_CONFIG_SCHEMA_PATH} drifted from the registry; run ${REGENERATE}`,
    ).toEqual(generated);
  });

  it("has a leaf, with its docs text, for every file setting", () => {
    for (const setting of FILE_SETTINGS) {
      const leaf = nodeAt(generated, setting.key);
      expect(leaf?.["description"]).toBe(setting.description);
      expect(leaf?.["examples"]).toEqual([setting.example]);
    }
  });

  it("never holds a secret's key, a secret-shaped key or a secret's example", () => {
    const text = JSON.stringify(generated);
    for (const setting of SERVER_SETTINGS.filter((row) => row.secret)) {
      expect(nodeAt(generated, setting.key)).toBeUndefined();
      expect(text).not.toContain(JSON.stringify(setting.example));
    }
    expect(propertyNames(generated).filter((name) => SECRET_SHAPED.test(name))).toEqual([]);
  });

  it("makes remoteBrowsers a list whose entries name their kind", () => {
    const list = (generated["properties"] as Record<string, JsonSchema>)["remoteBrowsers"];
    expect(list?.["type"]).toBe("array");
    expect(nodeAt(generated, "remoteBrowsers[]")?.["required"]).toEqual(["kind"]);
    expect(nodeAt(generated, "remoteBrowsers[].endpoint")).toBeUndefined();
  });

  it("closes every object, so an unknown key is refused", () => {
    const open: string[] = [];
    const visit = (node: JsonSchema, path: string): void => {
      if (node["type"] === "array" && typeof node["items"] === "object") {
        visit(node["items"] as JsonSchema, `${path}[]`);
        return;
      }
      if (node["type"] !== "object" || !("properties" in node)) {
        return;
      }
      if (node["additionalProperties"] !== false) {
        open.push(path);
      }
      for (const [name, child] of Object.entries(
        node["properties"] as Record<string, JsonSchema>,
      )) {
        visit(child, path === "" ? name : `${path}.${name}`);
      }
    };
    visit(generated, "");
    expect(open).toEqual([]);
  });
});
