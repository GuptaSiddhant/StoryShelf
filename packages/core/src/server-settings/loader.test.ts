import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ServerConfigError } from "./file-errors.ts";
import { loadServerConfig, SERVER_CONFIG_FILE_NAME } from "./loader.ts";

const SENTINEL = "sentinel-value-7c1f";

let root: string;
let project: string;
let imagePath: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "storyshelf-config-"));
  project = join(root, "project");
  await mkdir(project);
  imagePath = join(root, "image", "storyshelf.server.jsonc");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const lookup = (): { projectDir: string; imagePath: string } => ({
  projectDir: project,
  imagePath,
});

async function put(path: string, content: unknown): Promise<string> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}

async function refusal(env: Record<string, string>): Promise<ServerConfigError> {
  const error: unknown = await loadServerConfig(env, lookup()).then(
    () => null,
    (error_: unknown) => error_,
  );
  expect(error).toBeInstanceOf(ServerConfigError);
  expect((error as Error).message).not.toContain(SENTINEL);
  return error as ServerConfigError;
}

describe("loadServerConfig", () => {
  it("is valid with no file at all", async () => {
    expect(await loadServerConfig({}, lookup())).toEqual({ origin: "none", file: {} });
  });

  it("reads the project's file beside its package.json", async () => {
    const path = await put(
      join(project, SERVER_CONFIG_FILE_NAME),
      '{ // jsonc\n "trustProxy": 1, }',
    );
    expect(await loadServerConfig({}, lookup())).toEqual({
      origin: "project",
      location: path,
      file: { trustProxy: 1 },
    });
  });

  it("prefers the image's file over the project's", async () => {
    await put(join(project, SERVER_CONFIG_FILE_NAME), { trustProxy: 1 });
    await put(imagePath, { trustProxy: 2 });
    expect(await loadServerConfig({}, lookup())).toMatchObject({
      origin: "image",
      file: { trustProxy: 2 },
    });
  });

  it("prefers SHELF_SERVER_CONFIG over the image's file", async () => {
    await put(imagePath, { trustProxy: 2 });
    const named = await put(join(root, "named.jsonc"), { trustProxy: 3 });
    expect(await loadServerConfig({ SHELF_SERVER_CONFIG: named }, lookup())).toEqual({
      origin: "env-path",
      location: named,
      file: { trustProxy: 3 },
    });
  });

  it("prefers SHELF_SERVER_CONFIG_JSON over every file", async () => {
    await put(imagePath, { trustProxy: 2 });
    expect(
      await loadServerConfig(
        { SHELF_SERVER_CONFIG_JSON: '{ "trustProxy": 4 }', SHELF_SERVER_CONFIG: "" },
        lookup(),
      ),
    ).toEqual({
      origin: "env-json",
      location: "SHELF_SERVER_CONFIG_JSON",
      file: { trustProxy: 4 },
    });
  });

  it("refuses both variables at once", async () => {
    const error = await refusal({
      SHELF_SERVER_CONFIG_JSON: "{}",
      SHELF_SERVER_CONFIG: join(root, "x"),
    });
    expect(error.problems).toEqual([
      "SHELF_SERVER_CONFIG_JSON and SHELF_SERVER_CONFIG are both set; set one",
    ]);
  });

  it("refuses a named file that does not exist", async () => {
    const error = await refusal({ SHELF_SERVER_CONFIG: join(root, "missing.jsonc") });
    expect(error.problems).toEqual(["SHELF_SERVER_CONFIG names a file that does not exist"]);
  });

  it("refuses a file it cannot read, by the error's code", async () => {
    const dir = join(root, "dir.jsonc");
    await mkdir(dir);
    const error = await refusal({ SHELF_SERVER_CONFIG: dir });
    expect(error.problems).toEqual(["the file cannot be read (EISDIR)"]);
  });

  it("refuses an invalid file, naming key paths only", async () => {
    const error = await refusal({
      SHELF_SERVER_CONFIG_JSON: `{ "capture": { "concurrency": "${SENTINEL}" }, "secret": "${SENTINEL}" }`,
    });
    expect(error.origin).toBe("SHELF_SERVER_CONFIG_JSON");
    expect(error.problems).toHaveLength(2);
  });

  it("refuses a setting set in the file and the environment, naming both", async () => {
    const error = await refusal({
      SHELF_SERVER_CONFIG_JSON: '{ "capture": { "concurrency": 2 } }',
      SHELF_CAPTURE_CONCURRENCY: SENTINEL,
    });
    expect(error.problems).toEqual([
      "capture.concurrency: set in the config file and by SHELF_CAPTURE_CONCURRENCY; each setting has one home, so remove one of them",
    ]);
  });
});
