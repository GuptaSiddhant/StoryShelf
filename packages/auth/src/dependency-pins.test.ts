/**
 * Every better-auth package is pinned to one exact version, `@better-auth/core` included.
 *
 * `@better-auth/passkey` and `@better-auth/sso` take `@better-auth/core` as a `^` peer. Without
 * our own exact pin npm installs the newest core next to an older `better-auth`, the two ask for
 * different exact `better-call` versions, and npm 11.21 (Node 24.23) never finishes `npm install`
 * of a scaffolded server.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  dependencies: Record<string, string>;
};

const betterAuthPins = Object.entries(manifest.dependencies).filter(
  ([name]) => name === "better-auth" || name.startsWith("@better-auth/"),
);

describe("better-auth dependency pins", () => {
  it("pins @better-auth/core, the peer the plugins resolve", () => {
    expect(manifest.dependencies).toHaveProperty("@better-auth/core");
  });

  it("pins every better-auth package to the same exact version", () => {
    const versions = new Set(betterAuthPins.map(([, version]) => version));
    expect(versions.size).toBe(1);
    expect([...versions][0]).toMatch(/^\d+\.\d+\.\d+$/u);
  });
});
