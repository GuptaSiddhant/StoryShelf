import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SERVER_CONFIG_REFERENCE_PATH, serverConfigReference } from "./reference.ts";
import { FILE_SETTINGS, SERVER_SECRETS } from "./registry.ts";

const ROOT = join(import.meta.dirname, "../../../..");
const REGENERATE = "nub packages/core/scripts/server-config-reference.ts";

describe("the configuration reference page", () => {
  const generated = serverConfigReference();

  it(`matches the committed ${SERVER_CONFIG_REFERENCE_PATH}`, () => {
    const committed = readFileSync(join(ROOT, SERVER_CONFIG_REFERENCE_PATH), "utf8");
    expect(
      committed,
      `${SERVER_CONFIG_REFERENCE_PATH} drifted from the registry; run ${REGENERATE}`,
    ).toBe(generated);
  });

  it("lists every file setting and every secret name", () => {
    for (const setting of FILE_SETTINGS) {
      expect(generated).toContain(`#### \`${setting.key}\``);
    }
    for (const name of SERVER_SECRETS) {
      expect(generated).toContain(`\`${name}\``);
    }
  });
});
