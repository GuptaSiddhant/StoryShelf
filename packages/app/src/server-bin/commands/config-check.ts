import {
  isServerConfigError,
  loadServerConfig,
  type LoadedServerConfig,
} from "@storyshelf/core/config";
import type { CommandContext } from "./context.ts";

/** One finding of `doctor` about the config file. */
export interface ConfigCheck {
  status: "pass" | "fail";
  message: string;
  /** The loaded file, when it is valid. */
  config?: LoadedServerConfig;
}

/** Where the file came from, for the doctor's line. */
function foundLine(config: LoadedServerConfig): string {
  if (config.origin === "none") {
    return "No config file (storyshelf.server.jsonc): every setting comes from the environment or its default";
  }
  return `Config file is valid (${config.location ?? config.origin})`;
}

/**
 * `doctor`'s config check: the same lookup and validation `serve` runs (ADR 0056, decision 4), without
 * starting anything. A refusal is a failed check whose message names key paths and variables, never a
 * value; any other error is rethrown.
 */
export async function configCheck(ctx: CommandContext): Promise<ConfigCheck> {
  try {
    const config = await loadServerConfig(ctx.env, { projectDir: ctx.flags.dir ?? process.cwd() });
    return { status: "pass", message: foundLine(config), config };
  } catch (error) {
    if (!isServerConfigError(error)) throw error;
    return { status: "fail", message: error.message };
  }
}
