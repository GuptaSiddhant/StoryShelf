import { migrateEnvironment, type ServerConfigMigration } from "@storyshelf/core/config";
import type { CommandContext } from "./context.ts";

/** A comment block listing `names`, or nothing when there are none. */
function nameBlock(title: string, names: readonly string[]): string[] {
  return names.length === 0 ? [] : ["//", `// ${title}`, ...names.map((name) => `//   ${name}`)];
}

/** The printed file: a comment header (names only), then the JSON. */
export function migrationText(migration: ServerConfigMigration): string {
  return [
    "// storyshelf.server.jsonc, written by `storyshelf-server config migrate` from the environment.",
    "// Platform values (PORT, DATABASE_URL, AWS_* and the cloud SDKs' own) stay in the environment.",
    ...nameBlock(
      "Keep these secret variables in the environment (their values are not printed):",
      migration.secrets,
    ),
    ...nameBlock(
      "Unset these variables once this file is in place; the image refuses to start while one is set:",
      migration.moved,
    ),
    JSON.stringify(migration.file, null, 2),
  ].join("\n");
}

/**
 * `config migrate` (ADR 0056, decision 7): print the `storyshelf.server.jsonc` the current environment
 * stands for, so `storyshelf-server config migrate > storyshelf.server.jsonc` writes it. Secrets are
 * named, never printed. A variable whose value no key accepts is named on stderr (exit 1) and left
 * out of the file. Loads no instance module and connects nowhere.
 */
export function configMigrate(ctx: CommandContext): number {
  const migration = migrateEnvironment(ctx.env);
  ctx.io.out(migrationText(migration));
  for (const problem of migration.problems) {
    ctx.io.err(`storyshelf-server config migrate: ${problem}`);
  }
  return migration.problems.length === 0 ? 0 : 1;
}
