import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { instanceDir, recordingIo, tablesOf } from "../__fixtures__/instance-dir.ts";
import { runServerBin } from "../main.ts";

const SENTINEL = "sentinel-value-7c1f";

function lineFor(stdout: readonly string[], key: string): string | undefined {
  return stdout.find((line) => line.startsWith(`${key} `));
}

describe("config print", () => {
  it("prints every setting with its source, and says when there is no file", async () => {
    const { dir } = instanceDir();
    const io = recordingIo();
    const env = { SHELF_PURGE_TTL_DAYS: "30" };
    expect(await runServerBin(["config", "print", "--dir", dir], io, env)).toBe(0);
    expect(io.stdout[0]).toBe(
      "# No config file: values come from the environment or their defaults",
    );
    expect(lineFor(io.stdout, "retention.purgeTtlDays")).toMatch(
      /"30" {2}\(env SHELF_PURGE_TTL_DAYS\)$/u,
    );
    expect(lineFor(io.stdout, "auth.mode")).toMatch(/"password" {2}\(default\)$/u);
  });

  it("reads the project's file, shows secrets as set/unset and URLs as their origin", async () => {
    const { dir, dataDir } = instanceDir();
    writeFileSync(
      join(dir, "storyshelf.server.jsonc"),
      `{ // the project's file
        "capture": { "concurrency": 3 },
        "branding": { "logoUrl": "https://cdn.example.com/${SENTINEL}/logo.svg" },
      }`,
    );
    const io = recordingIo();
    const env = {
      SHELF_SECRET: SENTINEL,
      SHELF_PUBLIC_BASE_URL: `https://shelf.example.com/${SENTINEL}?q=${SENTINEL}`,
    };
    expect(await runServerBin(["config", "print", "--dir", dir], io, env)).toBe(0);
    expect(io.stdout[0]).toBe(`# Config file: ${join(dir, "storyshelf.server.jsonc")}`);
    expect(lineFor(io.stdout, "capture.concurrency")).toMatch(/ 3 {2}\(file\)$/u);
    expect(lineFor(io.stdout, "branding.logoUrl")).toMatch(
      / https:\/\/cdn\.example\.com {2}\(file\)$/u,
    );
    expect(lineFor(io.stdout, "publicBaseUrl")).toMatch(
      / https:\/\/shelf\.example\.com {2}\(env /u,
    );
    expect(lineFor(io.stdout, "secret")).toMatch(/ set {2}\(env SHELF_SECRET\)$/u);
    expect(lineFor(io.stdout, "previousSecret")).toMatch(/ unset {2}\(default\)$/u);
    expect([...io.stdout, ...io.stderr].join("\n")).not.toContain(SENTINEL);
    // It loads no instance and builds no app, so it never migrates.
    expect(tablesOf(dataDir)).toEqual([]);
  });

  it("refuses an invalid file with key paths only, exit 1", async () => {
    const { dir } = instanceDir();
    const io = recordingIo();
    const env = {
      SHELF_SERVER_CONFIG_JSON: `{ "secret": "${SENTINEL}", "capture": { "concurency": 1 } }`,
    };
    expect(await runServerBin(["config", "print", "--dir", dir], io, env)).toBe(1);
    const text = io.stderr.join("\n");
    expect(text).toContain("secret: a secret, which stays in the environment (SHELF_SECRET)");
    expect(text).toContain("capture.concurency: unknown key");
    expect([...io.stdout, ...io.stderr].join("\n")).not.toContain(SENTINEL);
  });
});
