import { describe, expect, it } from "vitest";
import { setOption } from "../config-env.ts";
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  MAX_CAPTURE_ASSET_CACHE_SECONDS,
  OPERATOR_SETTINGS,
  shelfConfigSchema,
} from "../config.ts";
import { SETTING_KINDS } from "./kinds.ts";
import { NON_CONFIG_NAMES } from "./non-config.ts";
import {
  envNameOf,
  FILE_SETTINGS,
  REGISTRY_ENV_NAMES,
  SERVER_SECRETS,
  SERVER_SETTINGS,
  serverSetting,
} from "./registry.ts";

/** ADR 0056, decision 2: the closed list of secrets, exactly as the decision names them. */
const ADR_SECRETS = [
  "SHELF_SECRET",
  "SHELF_SECRET_PREVIOUS",
  "SHELF_ADMIN_PASSWORD",
  "SHELF_ADMIN_TOKEN",
  "SHELF_OIDC_CLIENT_SECRET",
  "SHELF_SMTP_PASS",
  "SHELF_SES_SMTP_PASS",
  "SHELF_GITHUB_APP_PRIVATE_KEY",
  "SHELF_GITLAB_TOKEN",
  "SHELF_FIGMA_CLIENT_SECRET",
  "SHELF_VAPID_PRIVATE_KEY",
  "SHELF_REMOTE_BROWSER_TOKEN",
  "SHELF_REMOTE_BROWSER_ENDPOINT",
  "SHELF_AZURE_CONNECTION_STRING",
  "ANTHROPIC_API_KEY",
];

/** ADR 0056, decision 4: a key whose name ends like this is secret-shaped and refused in the file. */
const SECRET_SHAPED = /(?:password|secret|token|privatekey)$/iu;

describe("server settings registry", () => {
  it("gives every setting one key and every environment name one setting", () => {
    const keys = SERVER_SETTINGS.map((setting) => setting.key);
    expect(new Set(keys).size).toBe(keys.length);
    const names = SERVER_SETTINGS.flatMap((setting) => setting.env);
    expect(new Set(names).size).toBe(names.length);
    expect(REGISTRY_ENV_NAMES.size).toBe(names.length);
  });

  it("names keys as camelCase paths and environment names as SHELF_* (or the provider's key)", () => {
    for (const setting of SERVER_SETTINGS) {
      expect(setting.key).toMatch(/^[a-z][A-Za-z]*(?:\[\])?(?:\.[a-z][A-Za-z]*(?:\[\])?)*$/u);
      for (const name of setting.env) {
        expect(name === "ANTHROPIC_API_KEY" || /^SHELF_[A-Z0-9_]+$/u.test(name)).toBe(true);
      }
      expect(setting.description.length).toBeGreaterThan(10);
    }
  });

  it.each(SERVER_SETTINGS.map((setting) => [setting.key, setting] as const))(
    "%s: its example and default fit its schema",
    (_key, setting) => {
      expect(setting.schema.safeParse(setting.example).success).toBe(true);
      if ("default" in setting) {
        expect(setting.schema.safeParse(setting.default).success).toBe(true);
      }
    },
  );

  it("lists exactly ADR 0056's secrets, and gives none a default", () => {
    expect(new Set(SERVER_SECRETS)).toEqual(new Set(ADR_SECRETS));
    expect(SERVER_SECRETS).toHaveLength(ADR_SECRETS.length);
    for (const setting of SERVER_SETTINGS.filter((row) => row.secret)) {
      expect("default" in setting).toBe(false);
    }
  });

  it("keeps secret-shaped key names for secrets only", () => {
    for (const setting of FILE_SETTINGS) {
      expect(setting.key.split(".").at(-1)).not.toMatch(SECRET_SHAPED);
    }
  });

  it("keeps the registry and the non-config list apart", () => {
    for (const { name } of NON_CONFIG_NAMES) {
      expect(REGISTRY_ENV_NAMES.has(name)).toBe(false);
    }
  });

  it("returns a key's environment name, and refuses a file-only key", () => {
    expect(envNameOf("database.poolMax")).toBe("SHELF_DATABASE_POOL_MAX");
    expect(envNameOf("storage.bucket")).toBe("SHELF_S3_BUCKET");
    expect(serverSetting("storage.bucket").env).toEqual(["SHELF_S3_BUCKET", "SHELF_GCS_BUCKET"]);
    expect(() => envNameOf("storybookHosting.baseDomain")).toThrow(
      "storybookHosting.baseDomain has no environment name",
    );
  });
});

describe("the operator limits view", () => {
  it("is the registry's operator rows, in order, with their environment text", () => {
    const rows = SERVER_SETTINGS.filter((setting) => "operator" in setting);
    expect(OPERATOR_SETTINGS.map((setting) => setting.key)).toEqual(rows.map((row) => row.key));
    expect(OPERATOR_SETTINGS.map((setting) => setting.name)).toEqual(rows.map((row) => row.env[0]));
  });

  it("gives each ShelfConfig row a file example the option's own schema accepts", () => {
    for (const setting of SERVER_SETTINGS) {
      if (!("operator" in setting) || "section" in setting.operator) {
        continue;
      }
      const candidate: Record<string, unknown> = {};
      setOption(candidate, setting.operator.option, setting.example);
      expect(shelfConfigSchema.safeParse(candidate).success).toBe(true);
    }
  });

  it("restates the option code's bounds and defaults", () => {
    expect(serverSetting("capture.assetCacheSeconds").schema.safeParse(3601).success).toBe(false);
    expect(
      serverSetting("capture.assetCacheSeconds").schema.safeParse(MAX_CAPTURE_ASSET_CACHE_SECONDS)
        .success,
    ).toBe(true);
    expect(serverSetting("uploads.maxBytes").default).toBe(DEFAULT_MAX_UPLOAD_BYTES);
  });
});

describe("pluggable kinds", () => {
  it.each([
    ["database.kind", "database"],
    ["storage.kind", "storage"],
    ["imageEngine.kind", "imageEngine"],
    ["remoteBrowsers[].kind", "remoteBrowsers"],
  ] as const)("%s accepts exactly the kinds of its table", (key, part) => {
    const kinds = SETTING_KINDS[part].map((entry) => entry.kind);
    const schema = serverSetting(key).schema;
    for (const kind of kinds) {
      expect(schema.safeParse(kind).success).toBe(true);
    }
    expect(schema.safeParse("some-module").success).toBe(false);
    expect(schema.options).toEqual(kinds);
  });

  it("names only our own subpaths", () => {
    for (const entry of Object.values(SETTING_KINDS).flat()) {
      expect(entry.module).toMatch(/^@storyshelf\/[a-z-]+\/[a-z0-9/-]+$/u);
    }
  });
});
