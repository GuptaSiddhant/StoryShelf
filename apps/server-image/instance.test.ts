import { createShelfApp } from "@storyshelf/app";
import {
  loadServerConfig,
  RemovedSettingError,
  type ServerConfigFile,
} from "@storyshelf/core/config";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import instance from "./instance.ts";

const SECRET = "s".repeat(40);
const SIGN_IN = { SHELF_SECRET: SECRET, SHELF_ADMIN_PASSWORD: "a-long-password-value" };
const dirs: string[] = [];

/** A fresh data directory under the repository's `.tmp/`. */
function dataDir(): string {
  const root = join(import.meta.dirname, "../../.tmp");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "image-instance-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The image's options for `file` and `env`, as `storyshelf-server` builds them. */
async function optionsOf(file: ServerConfigFile, env: Record<string, string> = SIGN_IN) {
  return await instance.factory(env, file);
}

describe("the image's removed variables (ADR 0056, decision 7)", () => {
  it("refuse boot, naming the key path, before any adapter opens", async () => {
    const dir = join(dataDir(), "never-made");
    const env = { ...SIGN_IN, SHELF_DATA_DIR: dir, SHELF_STORYBOOK_HOSTING: "sandboxed" };
    const error = await optionsOf({ dataDir: dir }, env).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RemovedSettingError);
    expect((error as Error).message).toContain("SHELF_DATA_DIR -> dataDir");
    expect((error as Error).message).toContain("SHELF_STORYBOOK_HOSTING -> storybookHosting.mode");
    expect(existsSync(dir)).toBe(false);
  });

  it("still refuse with a leftover SHELF_ALLOW_OLD_NAMES=1", async () => {
    const env = { ...SIGN_IN, SHELF_CAPTURE: "off", SHELF_ALLOW_OLD_NAMES: "1" };
    await expect(optionsOf({ dataDir: dataDir() }, env)).rejects.toThrow(RemovedSettingError);
  });
});

describe("the image's options from the file", () => {
  it("apply the file's settings and keep the secrets from the environment", async () => {
    const dir = dataDir();
    const options = await optionsOf({
      dataDir: dir,
      publicBaseUrl: "https://shelf.example.com",
      trustProxy: 1,
      capture: { enabled: false },
      retention: { purgeTtlDays: 30 },
      branding: { name: "Acme" },
    });
    expect(options.testing).toBeUndefined();
    expect(options.ui).toEqual({ name: "Acme" });
    expect(options.config).toMatchObject({
      secret: SECRET,
      publicBaseUrl: "https://shelf.example.com",
      trustProxy: 1,
      purgeTtlDays: 30,
      scratchDir: dir,
    });
    expect(existsSync(join(dir, "shelf.db"))).toBe(true);
  });

  it("keep the hosting variant capture-off with its baked file", async () => {
    const baked = await loadServerConfig(
      {},
      {
        projectDir: "/nonexistent",
        imagePath: join(import.meta.dirname, "config/hosting.server.jsonc"),
      },
    );
    expect(baked.origin).toBe("image");
    expect(baked.file).toEqual({ capture: { enabled: false } });
    const options = await optionsOf({ ...baked.file, dataDir: dataDir() });
    expect(options.testing).toBeUndefined();
  });

  it("turn capture on in the full image, with the runner's tunables", async () => {
    const options = await optionsOf({ dataDir: dataDir(), capture: { concurrency: 2 } });
    expect(options.testing?.runner).toBeDefined();
  });

  it("boot subdomain hosting, with the __Host- session cookie the app requires", async () => {
    const options = await optionsOf({
      dataDir: dataDir(),
      publicBaseUrl: "https://shelf.example.com",
      storybookHosting: { mode: "subdomain", baseDomain: "stories.example.com" },
      capture: { enabled: false },
    });
    expect(options.config?.storybookHosting).toEqual({
      mode: "subdomain",
      baseDomain: "stories.example.com",
    });
    expect(options.auth?.hostSessionCookie).toBe(true);
    const app = createShelfApp(options, { mode: "tool" });
    await app.lifecycle.teardown();
  });
});
