import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * The Terraform modules (#1601, ADR 0056) take every non-secret setting as one `config` object and
 * hand it to the image as `SHELF_SERVER_CONFIG_JSON`. HCL cannot read the generated schema, so each
 * module lists the top-level keys it accepts: they must not drift from the schema.
 */
const GENERATED = new URL("../../config/storyshelf.server.schema.json", import.meta.url);
const CLOUDS = ["aws", "azure", "gcp"] as const;

function moduleFile(cloud: string, name: string): string {
  return readFileSync(new URL(`../../deploy/terraform/${cloud}/${name}`, import.meta.url), "utf8");
}

/** The keys listed in the `config` variable's validation. */
function acceptedKeys(cloud: string): string[] {
  const block = /variable "config" \{[\s\S]*?contains\(\[(?<keys>[\s\S]*?)\], key\)/u.exec(
    moduleFile(cloud, "variables.tf"),
  )?.groups?.["keys"];
  expect(block, `${cloud} declares the config variable`).toBeDefined();
  return [...(block ?? "").matchAll(/"(?<key>[^"]+)"/gu)].map(
    (match) => match.groups?.["key"] ?? "",
  );
}

describe.each(CLOUDS)("the %s Terraform module's config", (cloud) => {
  it("accepts exactly the top-level keys of the generated config schema", () => {
    const schema = JSON.parse(readFileSync(GENERATED, "utf8")) as {
      properties: Record<string, unknown>;
    };
    expect(acceptedKeys(cloud).toSorted()).toEqual(Object.keys(schema.properties).toSorted());
  });

  it("passes the file as SHELF_SERVER_CONFIG_JSON and no setting as a variable", () => {
    const compute = moduleFile(cloud, "compute.tf");
    expect(compute).toContain("SHELF_SERVER_CONFIG_JSON");
    expect(compute).toContain("jsonencode(local.server_config)");
    const settings = [...compute.matchAll(/\bSHELF_[A-Z_]+/gu)].map((match) => match[0]);
    const secrets = new Set([
      "SHELF_SERVER_CONFIG_JSON",
      "SHELF_SECRET",
      "SHELF_ADMIN_PASSWORD",
      "SHELF_ADMIN_TOKEN",
      "SHELF_OIDC_CLIENT_SECRET",
      "SHELF_GITHUB_APP_PRIVATE_KEY",
      "SHELF_GITLAB_TOKEN",
      "SHELF_REMOTE_BROWSER_ENDPOINT",
      "SHELF_REMOTE_BROWSER_TOKEN",
    ]);
    expect(settings.filter((name) => !secrets.has(name))).toEqual([]);
  });
});
