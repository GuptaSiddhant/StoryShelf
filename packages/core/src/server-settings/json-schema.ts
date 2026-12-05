/**
 * The JSON Schema of `storyshelf.server.jsonc` (ADR 0056, decision 1), generated from the registry:
 * one nested, closed object per key path (a `name[]` segment is a list of closed objects that each
 * name their `kind`), each leaf the setting's zod schema with its docs text.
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

/** A `name[]` segment: a list of closed objects, each naming its `kind`. */
const LIST_SEGMENT = /^(?<name>\w+)\[\]$/u;

/** The child object of `node` at `segment`, made on the way; a list segment yields its item. */
function childOf(node: ObjectNode, segment: string): ObjectNode {
  const list = LIST_SEGMENT.exec(segment)?.groups?.["name"];
  if (list === undefined) {
    return (node.properties[segment] ??= objectNode()) as ObjectNode;
  }
  const array = (node.properties[list] ??= {
    type: "array",
    items: { ...objectNode(), required: ["kind"] },
  }) as JsonSchema & { items: ObjectNode };
  return array.items;
}

/** The object node at `path` under `root`, made on the way. */
function parentOf(root: ObjectNode, path: readonly string[]): ObjectNode {
  let node = root;
  for (const segment of path) {
    node = childOf(node, segment);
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
