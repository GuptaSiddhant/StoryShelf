import { OPERATOR_SETTINGS } from "@storyshelf/core/config";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The Helm chart (#1558) renders its `config` map as the variables this image reads: they must not drift. */
const CHART = new URL("../../deploy/helm/storyshelf/", import.meta.url);

/** `path: SHELF_NAME` lines of the chart's `storyshelf.settingNames` template. */
function chartSettings(): Map<string, string> {
  const helpers = readFileSync(new URL("templates/_helpers.tpl", CHART), "utf8");
  const block = /define "storyshelf\.settingNames" -\}\}\n(?<body>[\s\S]*?)\n\{\{- end -\}\}/u.exec(
    helpers,
  )?.groups?.["body"];
  expect(block).toBeDefined();
  return new Map(
    (block ?? "")
      .split("\n")
      .map((line) => /^(?<path>[\w.]+): (?<name>[A-Z_]+)$/u.exec(line)?.groups)
      .map((groups) => [groups?.["path"] ?? "?", groups?.["name"] ?? "?"] as const),
  );
}

/** Option paths the values schema accepts under `config`, as dotted leaves. */
function schemaPaths(): string[] {
  const schema = JSON.parse(readFileSync(new URL("values.schema.json", CHART), "utf8")) as {
    properties: { config: { properties: Record<string, Node> } };
  };
  return leaves("", schema.properties.config.properties);
}

interface Node {
  properties?: Record<string, Node>;
}

function leaves(prefix: string, properties: Record<string, Node>): string[] {
  return Object.entries(properties).flatMap(([key, node]) =>
    node.properties === undefined
      ? [`${prefix}${key}`]
      : leaves(`${prefix}${key}.`, node.properties),
  );
}

/** Settings the chart takes that are not operator limits: the image reads them elsewhere. */
const OTHER_SETTINGS: Readonly<Record<string, string>> = {
  trustProxy: "SHELF_TRUST_PROXY",
  publicBaseUrl: "SHELF_PUBLIC_BASE_URL",
  "storybookHosting.mode": "SHELF_STORYBOOK_HOSTING",
};

describe("the Helm chart's settings", () => {
  it("names every operator setting by its option path, and nothing the image does not read", () => {
    const expected = new Map<string, string>(Object.entries(OTHER_SETTINGS));
    for (const setting of OPERATOR_SETTINGS) {
      const path = setting.section === "ai" ? `ai.${setting.option}` : setting.option;
      expected.set(path, setting.name);
    }
    expect(Object.fromEntries(chartSettings())).toEqual(Object.fromEntries(expected));
  });

  it("accepts in values.schema.json exactly the settings the chart renders", () => {
    expect(schemaPaths().toSorted()).toEqual([...chartSettings().keys()].toSorted());
  });
});
