/**
 * The JSON Schema of `storyshelf.server.jsonc` (ADR 0056, decision 1), generated from the registry:
 * one nested, closed object per key path, each leaf the setting's zod schema with its docs text.
 * Secrets never appear. `config/storyshelf.server.schema.json` is the committed copy; a test fails
 * when the two drift (`nub packages/core/scripts/server-config-schema.ts` rewrites it).
 */
import { z } from "zod";
import { FILE_SETTINGS } from "./registry.ts";
import type { ServerSetting } from "./types.ts";

/** A JSON Schema node. */
export type JsonSchema = Record<string, unknown>;

/** Where the committed schema lives, relative to the repository root. */
export const SERVER_CONFIG_SCHEMA_PATH = "config/storyshelf.server.schema.json";

interface ObjectNode extends JsonSchema {
  type: "object";
  properties: Record<string, JsonSchema>;
  additionalProperties: false;
}

function objectNode(): ObjectNode {
  return { type: "object", properties: {}, additionalProperties: false };
}

/** The leaf of one setting: its value's schema, then description, default and example. */
function leafOf(setting: ServerSetting): JsonSchema {
  const { $schema: _dialect, ...value } = z.toJSONSchema(setting.schema, {
    io: "input",
    unrepresentable: "throw",
  }) as JsonSchema;
  return {
    ...value,
    description: setting.description,
    ...(setting.default === undefined ? {} : { default: setting.default }),
    examples: [setting.example],
  };
}

/** The object node at `path` under `root`, made on the way. */
function parentOf(root: ObjectNode, path: readonly string[]): ObjectNode {
  let node = root;
  for (const segment of path) {
    const next = (node.properties[segment] ??= objectNode()) as ObjectNode;
    node = next;
  }
  return node;
}

/** The config file's JSON Schema, from {@link FILE_SETTINGS}. */
export function serverConfigJsonSchema(): JsonSchema {
  const root = objectNode();
  root.properties["$schema"] = {
    type: "string",
    description: "This file's JSON Schema, for editor completion.",
  };
  for (const setting of FILE_SETTINGS) {
    const path = setting.key.split(".");
    const name = path.pop() ?? setting.key;
    parentOf(root, path).properties[name] = leafOf(setting);
  }
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "StoryShelf server configuration (storyshelf.server.jsonc)",
    description:
      "Every non-secret server setting (ADR 0056). Secrets stay in the environment; every key is optional.",
    ...root,
  };
}
