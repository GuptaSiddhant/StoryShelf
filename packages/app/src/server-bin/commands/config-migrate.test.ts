import {
  loadServerConfig,
  parseServerConfigText,
  validateServerConfig,
} from "@storyshelf/core/config";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { recordingIo } from "../__fixtures__/instance-dir.ts";
import { runServerBin } from "../main.ts";

const SECRET = "secret-value-4b2e".repeat(3);

const OLD_ENV = {
  SHELF_DATA_DIR: "/srv/shelf",
  SHELF_PUBLIC_BASE_URL: "https://shelf.example.com",
  SHELF_CAPTURE: "off",
  SHELF_PURGE_TTL_DAYS: "30",
  SHELF_SECRET: SECRET,
  SHELF_ADMIN_PASSWORD: SECRET,
  DATABASE_URL: `postgres://u:${SECRET}@db/shelf`,
};

const dirs: string[] = [];

/** An empty project directory this test owns, so no `.env` from elsewhere is read. */
function projectDir(): string {
  const root = join(import.meta.dirname, "../../../../../.tmp");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "config-migrate-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("config migrate", () => {
  it("prints a file the loader accepts, naming the secrets that stay and never a value", async () => {
    const io = recordingIo();
    expect(await runServerBin(["config", "migrate", "--dir", projectDir()], io, OLD_ENV)).toBe(0);
    const text = io.stdout.join("\n");
    expect(text).not.toContain(SECRET);
    expect(text).toContain("//   SHELF_SECRET\n//   SHELF_ADMIN_PASSWORD");
    expect(text).toContain("//   SHELF_DATA_DIR");
    const file = validateServerConfig(parseServerConfigText(text, "stdout"), "stdout");
    expect(file).toEqual({
      publicBaseUrl: "https://shelf.example.com",
      dataDir: "/srv/shelf",
      capture: { enabled: false },
      retention: { purgeTtlDays: 30 },
    });
    const loaded = await loadServerConfig(
      { SHELF_SECRET: SECRET, SHELF_SERVER_CONFIG_JSON: text },
      { projectDir: "/nonexistent", imagePath: "/nonexistent/x.jsonc" },
    );
    expect(loaded.file).toEqual(file);
    expect(io.stderr).toEqual([]);
  });

  it("names a value no key accepts on stderr, exits 1, and leaves it out", async () => {
    const io = recordingIo();
    const env = { SHELF_CAPTURE_CONCURRENCY: "many", SHELF_BRAND_NAME: "Acme" };
    expect(await runServerBin(["config", "migrate", "--dir", projectDir()], io, env)).toBe(1);
    expect(io.stderr).toEqual([
      "storyshelf-server config migrate: SHELF_CAPTURE_CONCURRENCY: its value is not valid for capture.concurrency; set the key by hand",
    ]);
    expect(io.stdout.join("\n")).not.toContain("many");
    expect(io.stdout.join("\n")).toContain('"name": "Acme"');
  });

  it("prints an empty file for an environment with nothing to move", async () => {
    const io = recordingIo();
    expect(await runServerBin(["config", "migrate", "--dir", projectDir()], io, {})).toBe(0);
    expect(io.stdout.join("\n")).toMatch(/\{\}$/u);
  });
});
