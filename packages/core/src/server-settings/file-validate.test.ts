import { describe, expect, it } from "vitest";
import { ServerConfigError } from "./file-errors.ts";
import { validateServerConfig } from "./file-validate.ts";

const SENTINEL = "sentinel-value-7c1f";

function problemsOf(raw: Record<string, unknown>): readonly string[] {
  try {
    validateServerConfig(raw, "test.jsonc");
  } catch (error) {
    expect(error).toBeInstanceOf(ServerConfigError);
    expect((error as Error).message).not.toContain(SENTINEL);
    return (error as ServerConfigError).problems;
  }
  throw new Error("expected a refusal");
}

describe("validateServerConfig", () => {
  it("accepts ADR 0056's example and drops $schema", () => {
    const file = validateServerConfig(
      {
        $schema: "https://storyshelf.dev/schema/server/0.19.json",
        publicBaseUrl: "https://shelf.example.com",
        database: { kind: "postgres", poolMax: 10 },
        storage: { kind: "s3", bucket: "acme-shelf" },
        storybookHosting: { mode: "subdomain", baseDomain: "stories.example.com" },
        auth: { oidc: { issuer: "https://login.example.com", clientId: "shelf" } },
        capture: { concurrency: 2 },
        retention: { purgeTtlDays: 30, branchTtlDays: 14 },
        trustProxy: 1,
        notifications: { smtp: { host: "smtp.example.com", port: 587, from: "shelf@example.com" } },
        branding: { name: "Acme Shelf", logoUrl: "https://example.com/logo.svg" },
        remoteBrowsers: [{ kind: "remote", name: "grid", engines: ["chromium"] }],
      },
      "x",
    );
    expect(file).not.toHaveProperty("$schema");
    expect(file["trustProxy"]).toBe(1);
  });

  it("accepts an empty file", () => {
    expect(validateServerConfig({}, "x")).toEqual({});
  });

  it("refuses unknown keys by path", () => {
    expect(
      problemsOf({ captur: { concurrency: SENTINEL }, capture: { concurency: SENTINEL } }),
    ).toEqual(["captur: unknown key", "capture.concurency: unknown key"]);
  });

  it("refuses a wrong type without the value", () => {
    expect(problemsOf({ capture: { concurrency: SENTINEL } })).toEqual([
      "capture.concurrency: invalid value (invalid_type, expected number)",
    ]);
    expect(problemsOf({ storybookHosting: { mode: SENTINEL } })[0]).toMatch(
      /^storybookHosting\.mode: invalid value \(/u,
    );
    expect(
      problemsOf({ capture: { viewports: [{ name: "a", width: SENTINEL, height: 1 }] } }),
    ).toEqual(["capture.viewports[0].width: invalid value (invalid_type, expected number)"]);
  });

  it("refuses two viewports of one name, which would share a capture's identity", () => {
    const viewports = [
      { name: "desktop", width: 1280, height: 800 },
      { name: "desktop", width: 375, height: 667 },
    ];
    expect(problemsOf({ capture: { viewports } })).toHaveLength(1);
    const one = { capture: { viewports: viewports.slice(0, 1) } };
    expect(validateServerConfig(one, "test")).toEqual(one);
  });

  it("refuses a branch or list that is not an object or list", () => {
    expect(problemsOf({ capture: SENTINEL })).toEqual([
      "capture: invalid value (expected an object)",
    ]);
    expect(problemsOf({ remoteBrowsers: SENTINEL })).toEqual([
      "remoteBrowsers: invalid value (expected a list of objects)",
    ]);
    expect(problemsOf({ remoteBrowsers: [SENTINEL, { name: "grid" }] })).toEqual([
      "remoteBrowsers[0]: invalid value (expected an object)",
      "remoteBrowsers[1].kind: required",
    ]);
    expect(problemsOf({ $schema: 3 })).toEqual(["$schema: invalid value (expected string)"]);
  });

  it("refuses every registry secret, naming its variable", () => {
    expect(
      problemsOf({
        secret: SENTINEL,
        auth: { admin: { password: SENTINEL } },
        remoteBrowsers: [
          { kind: "remote", endpoint: `wss://${SENTINEL}.example.com`, token: SENTINEL },
        ],
        ai: { apiKey: SENTINEL },
      }),
    ).toEqual([
      "secret: a secret, which stays in the environment (SHELF_SECRET), never in the file",
      "auth.admin.password: a secret, which stays in the environment (SHELF_ADMIN_PASSWORD), never in the file",
      "remoteBrowsers[0].endpoint: a secret, which stays in the environment (SHELF_REMOTE_BROWSER_ENDPOINT), never in the file",
      "remoteBrowsers[0].token: a secret, which stays in the environment (SHELF_REMOTE_BROWSER_TOKEN), never in the file",
      "ai.apiKey: a secret, which stays in the environment (ANTHROPIC_API_KEY), never in the file",
    ]);
  });

  it("refuses a secret-shaped key the registry does not know", () => {
    expect(
      problemsOf({
        database: { password: SENTINEL },
        branding: { signIn: { apiToken: SENTINEL } },
      }),
    ).toEqual([
      "database.password: a secret-shaped key; secrets stay in the environment, never in the file",
      "branding.signIn.apiToken: a secret-shaped key; secrets stay in the environment, never in the file",
    ]);
  });

  it("refuses a URL that carries a credential", () => {
    expect(
      problemsOf({
        publicBaseUrl: `https://admin:${SENTINEL}@shelf.example.com`,
        branding: { logoUrl: `https://cdn.example.com/logo.svg?token=${SENTINEL}` },
      }),
    ).toEqual([
      "publicBaseUrl: the URL carries a credential (user info or a secret-named query parameter); put it in a secret variable",
      "branding.logoUrl: the URL carries a credential (user info or a secret-named query parameter); put it in a secret variable",
    ]);
  });
});
