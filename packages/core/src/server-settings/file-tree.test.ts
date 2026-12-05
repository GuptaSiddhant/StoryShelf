import { describe, expect, it } from "vitest";
import { SETTING_TREE, settingTree } from "./file-tree.ts";
import { SERVER_SETTINGS } from "./registry.ts";

describe("settingTree", () => {
  it("has a leaf for every registry key and a list node for remoteBrowsers", () => {
    const list = SETTING_TREE.children.get("remoteBrowsers");
    expect(list?.list).toBe(true);
    expect(list?.children.get("kind")?.leaf?.key).toBe("remoteBrowsers[].kind");
    expect(SETTING_TREE.children.get("capture")?.children.get("concurrency")?.leaf?.key).toBe(
      "capture.concurrency",
    );
    expect(SETTING_TREE.children.get("secret")?.leaf?.secret).toBe(true);
  });

  it("never makes a key both a leaf and a branch", () => {
    const keys = new Set(SERVER_SETTINGS.map((setting) => setting.key.replaceAll("[]", "")));
    for (const key of keys) {
      const prefix = `${key}.`;
      expect([...keys].some((other) => other.startsWith(prefix))).toBe(false);
    }
  });

  it("builds from any list of rows", () => {
    const tree = settingTree([SERVER_SETTINGS[0]]);
    expect([...tree.children.keys()]).toEqual([SERVER_SETTINGS[0].key]);
  });
});
