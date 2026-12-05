import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { defineConfig } from "rolldown";

// `sharp` is the optional native image engine: it must resolve at runtime, never be inlined.
// `pg` (the rds-iam preset) stays external too: inlined, its `pg-pool` resolves to the ESM entry and
// `pg`'s CommonJS `require` gets a module namespace instead of the class (`Class extends value #<Object>`).
const EXTERNAL = /^(?:pino(?:\/|$)|pg(?:\/|$)|playwright(?:-core)?(?:\/|$)|sharp(?:\/|$))/u;

const root = resolve(import.meta.dirname ?? ".", "../..");

// The bundle inlines workspace sources, so stamp the `@storyshelf/app` version the health
// endpoint reports (what tsdown's `libConfig` does for published builds).
const appVersion = (
  JSON.parse(readFileSync(resolve(root, "packages/app/package.json"), "utf8")) as {
    version: string;
  }
).version;

export default defineConfig({
  platform: "node",
  // Absolute paths so the build works from any CWD (package dir locally,
  // repo root in Docker).
  // `worker` is the diff pool's thread entry: `@storyshelf/runner/images` spawns `new URL("worker.mjs", import.meta.url)`,
  // and once it is inlined into server.mjs that resolves next to it. Without it the pool would
  // silently fall back to diffing on the main thread.
  input: {
    // The instance module `storyshelf-server serve` loads (package.json#storyshelf.server), and
    // the `storyshelf-server` executable itself: both bundles share one copy of `@storyshelf/app`.
    instance: resolve(root, "apps/server-image/instance.ts"),
    bin: resolve(root, "packages/app/src/server-bin/bin.ts"),
    worker: resolve(root, "packages/runner/src/images/worker.ts"),
  },
  output: {
    dir: resolve(root, "apps/server-image/dist"),
    entryFileNames: "[name].mjs",
    format: "esm",
    // Inlined CommonJS deps (unzipper, ...) call `require("zlib")`, which ESM does not provide.
    banner:
      'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
  // The runtime image only carries the root-hoisted node_modules, not the per-package ones, and
  // hoisting picks one version per name (root zod is v3, the app needs v4). So inline every npm
  // dep so each resolves to its own version; only pino (worker transports load real files) and
  // Playwright (browser binaries) stay external, and both are hoisted in nub.jsonc.
  external: (id) => id.startsWith("node:") || builtinModules.includes(id) || EXTERNAL.test(id),
  transform: { define: { __PKG_VERSION__: JSON.stringify(appVersion) } },
  // Keep side-effect-only imports (e.g. `reflect-metadata`, required by tsyringe) in order.
  treeshake: { moduleSideEffects: true },
  resolve: {
    alias: {
      "@storyshelf/core": resolve(root, "packages/core/src/index.tsx"),
      "@storyshelf/app": resolve(root, "packages/app/src/index.tsx"),
      "@storyshelf/db/sqlite": resolve(root, "packages/db/src/sqlite/index.ts"),
      "@storyshelf/runner": resolve(root, "packages/runner/src/index.ts"),
      "@storyshelf/auth": resolve(root, "packages/auth/src/index.ts"),
      // Its `main` is a UMD build whose `require("./impl/…")` calls a bundle cannot see, so inline
      // the ES module build instead (its extensionless imports resolve here, not in plain Node).
      "jsonc-parser": resolve(root, "packages/core/node_modules/jsonc-parser/lib/esm/main.js"),
      // The preset loads the signer with a dynamic import; the runtime image carries only the
      // root `node_modules`, where the isolated linker does not put it, so inline this copy.
      "@aws-sdk/rds-signer": resolve(root, "apps/server-image/node_modules/@aws-sdk/rds-signer"),
      "@storyshelf/db/postgres/rds-iam": resolve(root, "packages/db/src/postgres/rds-iam.ts"),
      "@storyshelf/db/postgres": resolve(root, "packages/db/src/postgres/index.ts"),
      "@storyshelf/db/mysql": resolve(root, "packages/db/src/mysql/index.ts"),
    },
    conditionNames: ["source", "import", "default"],
  },
});
