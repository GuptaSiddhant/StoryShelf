import { readSetting } from "@storyshelf/common/settings";
import { access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { MISSING_URL_MESSAGE } from "../config.ts";
import { printError } from "./output.ts";
import { detectPackageRunner, installCommand } from "./runner.ts";
import { defaultSpawnProcess, type SpawnProcess } from "./spawn.ts";

export interface McpServeOptions {
  dir?: string;
  url?: string;
  slug?: string;
  token?: string;
  port?: string;
}

const MCP_CANDIDATES = [
  "src/index.ts",
  "src/index.js",
  "src/index.mjs",
  "index.ts",
  "index.js",
  "index.mjs",
] as const;

/** Find the entry of a scaffolded MCP project. */
export async function resolveMcpFile(dir: string): Promise<string> {
  for (const candidate of MCP_CANDIDATES) {
    const full = join(dir, candidate);
    try {
      // oxlint-disable-next-line no-await-in-loop -- probe in order
      await access(full);
      return full;
    } catch {
      continue;
    }
  }
  throw new Error(
    `No MCP entry found in ${dir} (looked for ${MCP_CANDIDATES.join(", ")}). Run "storyshelf-mcp init" first.`,
  );
}

/** Run a scaffolded MCP project (`storyshelf-mcp serve`). Flags map to SHELF_* env. */
export async function runMcpServe(
  options: McpServeOptions,
  deps: { spawnProcess?: SpawnProcess } = {},
): Promise<void> {
  const dir = resolve(options.dir ?? process.cwd());
  const file = await resolveMcpFile(dir);
  const env = childEnv(options);
  // The entry reads SHELF_URL itself; fail here with the one clear line instead of after a spawn.
  if (!readSetting(env, "SHELF_URL")) throw new Error(MISSING_URL_MESSAGE);
  // stdout is the protocol channel for stdio servers: all status goes to stderr.
  await warnIfUninstalled(dir);
  printError(`Starting MCP server: ${file}`);
  const spawnProcess = deps.spawnProcess ?? defaultSpawnProcess;
  const code = await spawnProcess(process.execPath, [file], { cwd: dir, env });
  if (code !== 0) {
    throw new Error(`MCP server exited with code ${code}`);
  }
}

function childEnv(options: McpServeOptions): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (options.url !== undefined) env["SHELF_URL"] = options.url;
  if (options.slug !== undefined) env["SHELF_SLUG"] = options.slug;
  if (options.token !== undefined) env["SHELF_TOKEN"] = options.token;
  if (options.port !== undefined) env["PORT"] = options.port;
  return env;
}

async function warnIfUninstalled(dir: string): Promise<void> {
  try {
    await access(join(dir, "node_modules"));
  } catch {
    const runner = await detectPackageRunner(dir);
    printError(`Warning: no node_modules in ${dir} — run "${installCommand(runner)}" there first.`);
  }
}
