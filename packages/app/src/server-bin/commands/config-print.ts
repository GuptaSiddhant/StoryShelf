import {
  effectiveSettings,
  loadServerConfig,
  type EffectiveSetting,
} from "@storyshelf/core/config";
import type { CommandContext } from "./context.ts";

/** The header line: where the file came from. */
function headerOf(origin: string, location: string | undefined): string {
  return origin === "none"
    ? "# No config file: values come from the environment or their defaults"
    : `# Config file: ${location ?? origin}`;
}

/** One line: the key, its printable value and its source (with the variable, for `env`). */
function lineOf(setting: EffectiveSetting, width: number): string {
  const source = setting.envName === undefined ? setting.source : `env ${setting.envName}`;
  return `${setting.key.padEnd(width)}  ${setting.display}  (${source})`;
}

/**
 * `config print`: the effective configuration (ADR 0056, decision 4), each value with its source
 * (`file`, `env` or `default`). Secrets show only as `set`/`unset` and URLs as their origin. It
 * validates the file as `serve` does, but loads no instance module and builds no app, so it never
 * migrates and connects nowhere.
 */
export async function configPrint(ctx: CommandContext): Promise<number> {
  const config = await loadServerConfig(ctx.env, { projectDir: ctx.flags.dir ?? process.cwd() });
  const settings = effectiveSettings(config.file, ctx.env);
  const width = Math.max(...settings.map((setting) => setting.key.length));
  ctx.io.out(headerOf(config.origin, config.location));
  for (const setting of settings) ctx.io.out(lineOf(setting, width));
  return 0;
}
