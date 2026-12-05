/**
 * The config file's shape as a tree of key segments, built from the registry: a branch per object,
 * a leaf per setting, and a list node per `name[]` segment (`remoteBrowsers[]`). Secrets are leaves
 * too, so a secret's key in the file is recognised and refused with its variable's name.
 */
import { SERVER_SETTINGS } from "./registry.ts";
import type { ServerSetting } from "./types.ts";

/** One node of the tree. */
export interface SettingNode {
  /** The setting at this key path, for a leaf. */
  readonly leaf?: ServerSetting;
  /** A `name[]` segment: a list of objects, each one a branch of the item's keys. */
  readonly list: boolean;
  readonly children: Map<string, SettingNode>;
}

const LIST_SEGMENT = /^(?<name>\w+)\[\]$/u;

function branch(list = false): SettingNode {
  return { list, children: new Map() };
}

/** The child of `node` at `segment`, made on the way. */
function childOf(node: SettingNode, segment: string): SettingNode {
  const list = LIST_SEGMENT.exec(segment)?.groups?.["name"];
  const name = list ?? segment;
  let child = node.children.get(name);
  if (child === undefined) {
    child = branch(list !== undefined);
    node.children.set(name, child);
  }
  return child;
}

/** The tree of `settings` (default: every registry row). */
export function settingTree(settings: readonly ServerSetting[] = SERVER_SETTINGS): SettingNode {
  const root = branch();
  for (const setting of settings) {
    const path = setting.key.split(".");
    const last = path.pop() ?? setting.key;
    let node = root;
    for (const segment of path) node = childOf(node, segment);
    node.children.set(last, { leaf: setting, list: false, children: new Map() });
  }
  return root;
}

/** The registry's tree, built once. */
export const SETTING_TREE: SettingNode = settingTree();
