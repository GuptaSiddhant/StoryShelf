import type { RenderedSnapshot } from "@storyshelf/core/adapter/capture-runner";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  evidenceDir,
  evidenceStem,
  executionDir,
  logLinesFor,
  writeMismatch,
} from "./gate-evidence.ts";

const KEY = JSON.stringify(["components-button--flaky-tag", "narrow"]);

function capture(bytes: string, switched?: boolean): RenderedSnapshot {
  return {
    story: {
      id: "components-button--flaky-tag",
      title: "Components/Button",
      name: "Flaky Tag",
      type: "story",
    },
    viewportName: "narrow",
    viewport: { name: "narrow", width: 420, height: 700 },
    screenshot: Buffer.from(bytes),
    ...(switched === undefined ? {} : { switched }),
  };
}

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map(async (dir) => await rm(dir, { recursive: true })));
});

async function tempDir(): Promise<string> {
  const root = resolve(import.meta.dirname, "..", "..", "..", ".tmp");
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, "gate-evidence-test-"));
  temps.push(dir);
  return dir;
}

describe("writeMismatch", () => {
  it("writes both images byte for byte and the metadata of each side", async () => {
    const dir = await tempDir();
    const warn = [{ storyId: "components-button--flaky-tag", phase: "finished" }, "story errored"];

    const paths = await writeMismatch(
      dir,
      "run-1",
      KEY,
      { capture: capture("fresh-png"), logs: [warn] },
      { capture: capture("switched-png", true), logs: [] },
    );

    const stem = join(dir, "run-1--components-button--flaky-tag_narrow");
    expect(paths).toEqual([`${stem}.expected.png`, `${stem}.actual.png`, `${stem}.json`]);
    expect(await readFile(`${stem}.expected.png`, "utf8")).toBe("fresh-png");
    expect(await readFile(`${stem}.actual.png`, "utf8")).toBe("switched-png");
    const meta = JSON.parse(await readFile(`${stem}.json`, "utf8")) as Record<string, unknown>;
    expect(meta).toMatchObject({
      label: "run-1",
      key: KEY,
      expected: { switched: false, bytes: 9, viewportName: "narrow", logs: [warn] },
      actual: { switched: true, bytes: 12, viewport: { width: 420, height: 700 } },
    });
  });

  it("writes the expected image alone when the other run has no capture", async () => {
    const dir = await tempDir();

    const missing: Parameters<typeof writeMismatch>[4] = undefined;
    await writeMismatch(dir, "fresh", KEY, { capture: capture("png"), logs: [] }, missing);

    expect((await readdir(dir)).toSorted()).toEqual([
      "fresh--components-button--flaky-tag_narrow.expected.png",
      "fresh--components-button--flaky-tag_narrow.json",
    ]);
  });

  it("writes the actual image alone when the base run has no capture", async () => {
    const dir = await tempDir();
    const missing: Parameters<typeof writeMismatch>[3] = undefined;

    await writeMismatch(dir, "fresh", KEY, missing, { capture: capture("png"), logs: [] });

    const stem = join(dir, "fresh--components-button--flaky-tag_narrow");
    expect((await readdir(dir)).toSorted()).toEqual([
      "fresh--components-button--flaky-tag_narrow.actual.png",
      "fresh--components-button--flaky-tag_narrow.json",
    ]);
    const meta = JSON.parse(await readFile(`${stem}.json`, "utf8")) as Record<string, unknown>;
    expect(meta["expected"]).toBeNull();
  });
});

describe("evidenceDir", () => {
  it("uses SHELF_GATE_ARTIFACTS_DIR when set, else the repository's .tmp", () => {
    expect(evidenceDir({ SHELF_GATE_ARTIFACTS_DIR: "/ci/gate" })).toBe("/ci/gate");
    expect(evidenceDir({})).toBe(
      resolve(import.meta.dirname, "..", "..", "..", ".tmp", "gate-evidence"),
    );
  });
});

describe("executionDir", () => {
  it("names one folder per execution, by time, process and a random token", () => {
    const at = new Date("2026-12-05T12:51:38.123Z");

    expect(executionDir("/ci/gate", at, 42, "abcd1234")).toBe(
      "/ci/gate/gate-2026-12-05T12-51-38.123Z-42-abcd1234",
    );
    expect(executionDir("/ci/gate", at, 43, "abcd1234")).not.toBe(
      executionDir("/ci/gate", at, 42, "abcd1234"),
    );
  });

  it("differs between two executions with the same time and process", () => {
    const at = new Date("2026-12-05T12:51:38.123Z");

    expect(executionDir("/ci/gate", at, 42)).not.toBe(executionDir("/ci/gate", at, 42));
  });
});

describe("evidenceStem", () => {
  it("keeps only file-name-safe characters", () => {
    expect(evidenceStem("reverse order", KEY)).toBe(
      "reverse_order--components-button--flaky-tag_narrow",
    );
  });
});

describe("logLinesFor", () => {
  it("keeps the calls whose fields name the story", () => {
    const mine = [{ storyId: "a", phase: "errored" }, "story reported an error while rendering"];
    const calls = [mine, [{ storyId: "b" }, "other"], ["no fields"], [null, "null fields"]];

    expect(logLinesFor(calls, "a")).toEqual([mine]);
  });
});
