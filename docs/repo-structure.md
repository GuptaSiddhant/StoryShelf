# Repository Structure

Annotated map of the StoryShelf monorepo. `AGENTS.md` is the workflow guide; this file is the spatial index.
For a visual overview, see [`architecture-diagrams.md`](./architecture-diagrams.md) §2 (Package Map) and §3 (Adapter Composition).

## Workspaces vs fixtures

`package.json → workspaces.packages` covers `./apps/*` + `./packages/*` only (installed with `nub`, locked in `nub.lock`).

`fixtures/storybook-{8,10,11}/` are **not** workspaces: independent `pnpm` installs with their own lockfiles, built on demand (`pnpm install && pnpm run build-storybook`). `storybook-static/` output is gitignored. Never import from fixtures; never add them to nub workspaces.

## Packages and apps

`docs:check` (`scripts/check-agents-refs.mjs`) fails when a `packages/*` or `apps/*` directory is missing from this list.

| Directory                    | Package                       | Role                                                                                           |
| ---------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `packages/core`              | `@storyshelf/core`            | Adapter interfaces, models, capture pipeline, job queue, diff, retention, publishing (no HTTP) |
| `packages/common`            | `@storyshelf/common`          | Dependency-light shared code: settings, outbound HTTP, redaction, tracing, errors, ids         |
| `packages/app`               | `@storyshelf/app`             | Hono app, `/api/v1`, server-rendered UI and the `storyshelf-server` bin                        |
| `packages/db`                | `@storyshelf/db`              | SQLite, Postgres and MySQL adapters with driver and cloud presets                              |
| `packages/storage`           | `@storyshelf/storage`         | S3, GCS, Azure and local storage adapters                                                      |
| `packages/auth`              | `@storyshelf/auth`            | Better Auth engine and presets                                                                 |
| `packages/runner`            | `@storyshelf/runner`          | Playwright capture runner, image codecs, remote browsers                                       |
| `packages/affected`          | `@storyshelf/affected`        | Dependency-graph tracing that selects the stories a change affects                             |
| `packages/observability`     | `@storyshelf/observability`   | OpenTelemetry tracing, metrics and log correlation                                             |
| `packages/ai`                | `@storyshelf/ai`              | AI insights (build triage, project health) on the Vercel AI SDK                                |
| `packages/mcp`               | `@storyshelf/mcp`             | MCP server over the `/api/v1` client, with the `storyshelf-mcp` bin                            |
| `packages/storybook-addon`   | `@storyshelf/storybook-addon` | Read-only review badge for Storybooks published by StoryShelf                                  |
| `packages/cli`               | `storyshelf`                  | Project CLI: upload, init, create, retry, cancel, protect                                      |
| `packages/create-storyshelf` | `create-storyshelf`           | `npm create storyshelf`: scaffolds a server project                                            |
| `apps/dev-server`            | `dev-server`                  | Local dev server, run from TypeScript source                                                   |
| `apps/fly-app`               | `fly-app`                     | Fly demo server                                                                                |
| `apps/server-image`          | `server-image`                | Product container image, published on each stable release                                      |
| `apps/website`               | `website`                     | Public docs site (Astro Starlight)                                                             |

## Bundler rule: tsdown for libs, rolldown for apps

- **Publishable packages** (`packages/*`): `tsdown` via `config/tsdown.ts` (`libConfig` for libraries, `cliConfig` for the CLI binary). Entry points derive from each `package.json` `exports` map.
- **Deployables** (`apps/fly-app`, `apps/server-image`): `rolldown` (`rolldown.config.ts` bundles `instance.ts` → `dist/instance.mjs` and the `storyshelf-server` bin → `dist/bin.mjs`).
- **No-build dev**: `apps/dev-server` runs TS source directly (`nub run serve`, `nub watch`).
- **Launcher ownership**: `apps/dev-server` and `apps/fly-app` each own their adapter
  wiring so deployments can diverge (locals vs Turso/S3). Shared code goes in
  `packages/`, not `apps/`.
  The CLI `create-storyshelf` template is standalone by design (registry installs, no
  workspace), so the template carries its own copy of the wiring.

Rationale: tsdown targets distributable ESM libraries (dts, per-entry outputs); rolldown targets single-file app bundles. Do not swap them without updating this section.

## Export mechanism (not `tsdown-entry`)

There is no `tsdown-entry` key. Each library `package.json` `exports` map carries `{ source: ./src/..., default: ./dist/... }`, plus a dist-only `publishConfig.exports`. npm does not apply `publishConfig.exports`, so the release (and `packed-install`) runs `scripts/materialize-exports.mjs`, which writes that dist-only map over `exports` in the staged manifest, and `scripts/check-packed-archives.mjs` fails when a packed `exports` or `bin` target is missing, a `source` condition ships or a source map ships (#1265). `npm publish` runs with `--ignore-scripts`: `prepublishOnly` would rebuild, and tsdown writes the `source` conditions back. `storyshelf` (cli) and `@storyshelf/mcp` have plain `dist` exports and no `source` condition. `nub.jsonc → conditions: ["source"]` and `tsconfig.base.json → customConditions: ["source"]` resolve workspace imports to `.ts`/`.tsx` source in dev, editor, and `tsc`.

## Public import surface

- `@storyshelf/app` root barrel is the HTTP app: `createShelfApp` plus
  `ShelfApp`/`ShelfRouter`/`ShelfContext`/`ShelfLifecycle` and the re-exported
  option types (`ShelfOptions`/`ShelfConfig`/`UIConfig`/`BrandTheme` from core).
- `@storyshelf/app/node` is the Node host: `startServer({ app, port, handleSignals })` owns the
  listener, readiness, the bounded drain and the app's teardown (#394). `@hono/node-server` is a
  runtime dependency of app only; hosts that call `app.fetch` themselves never load it.
- `@storyshelf/core` root barrel is domain-only (config/logger/types surface).
  Importing it must never pull Hono into bundles that do not serve it
  (e.g. runners, the forked capture child) — enforced by keeping all HTTP modules in app.
- Everything else lives under a subpath: adapter interfaces under
  `core/adapter/*`, runtime capture (testing only) under `core/capture`, the job queue and
  consumer under `core/jobs`, publishing under `core/publish`, git build state under
  `core/build-state`, the Storybook catalog under `core/catalog`, logging under
  `core/logger` (the image engine contract is in `core/adapter/capture-runner`; codecs, worker pool and pixel diff are `@storyshelf/runner/images`), URLs under `core/urls`, storage paths
  under `core/paths`, tables/rows under `core/schema`, models under
  `core/models`, config under `core/config`, retention under `core/retention`,
  shared utils under `core/utils`, in-memory fakes under `core/test-helpers`.
  Internal tooling (`store`, `middleware`, pages) has no entry outside app
  and may change without notice.
- `Logger` canonical home is `core/logger` (the `core/types` re-export was
  removed in 0.2.0).
- `@storyshelf/ai` exports only `createAi` and its option types; the `Ai` contract
  (`core/ai`) and the pure evidence/redaction/budget code (`core/insights`) live in
  core so `ShelfOptions.ai` needs no dependency on the implementation package.
- `@storyshelf/mcp` is a thin `/api/v1` client (no core models/DB; it depends on `@storyshelf/common`, not core). Public surface: the `storyshelf-mcp` bin and the `@storyshelf/mcp/http` subpath (`createMcpHttpHandler`, `serveHttp`); tools stay internal (ADR 0017).
- `core/storage/local` (`packages/core/src/storage/local/`) is the built-in local filesystem `StorageAdapter`; the `@storyshelf/storage-local` package is removed (ADR 0049 amendment 2026-11-21).
- `packages/storage` (`@storyshelf/storage`) holds the cloud storage adapters as subpaths `/s3`, `/gcs` and `/azure` (`src/<backend>/`, each with its own contract and live tests) and `/local`, a re-export of core's `storage/local`. The SDKs are optional peers that only their own subpath loads (`src/peer-isolation.test.ts`).
- `packages/common` (`@storyshelf/common`) holds the dependency-light code shared across packages: `settings` (`readSetting`, the removed-settings guard), `http` (`httpJson`, the outbound guard), `redact`, `tracing` (spans, propagation, memoized instruments), `errors`, `ids` and the `Logger` type. Its only runtime dependency is `@opentelemetry/api`. Core re-exports every moved name from its existing subpaths (`utils`, `config`, `telemetry`).
- `core/telemetry` (`packages/core/src/telemetry/`) holds the runtime-agnostic helpers over
  `@opentelemetry/api`: `withSpan`, the propagation helpers, the memoized instruments, the database and
  storage wrappers and the HTTP middleware (ADR 0049, decision 7). `@storyshelf/app` imports them from
  there and does not depend on `@storyshelf/observability`. The otel-only part (`withSpan`, propagation, instruments) lives in `@storyshelf/common/tracing`,
  which `@storyshelf/observability` re-exports from its root barrel; the database and storage wrappers need core's adapter
  types and stay in core. Observability owns the Node SDK lifecycle under `observability/node`, depends on `common`
  and never installs core. `core` never imports `observability` (#1334).

## Schema layout (0.2.0 target, R2)

- `packages/core/src/schema/` — one module per entity, mirroring `packages/core/src/models/` 1:1 (`project.ts`, `build.ts`, `snapshot.ts`, `baseline.ts`, `comment.ts`, `label.ts`, `token.ts`, `webhook.ts`, `member.ts`, `user.ts`).
- The boot DDL is generated from core's neutral tables (`packages/core/src/db/tables/`, ADR 0041) into `packages/db/src/{sqlite,postgres,mysql}/generated-ddl.ts`, which is checked in: after changing a table run `nub packages/db/scripts/generate-ddl.ts` (`src/ddl-generator/drift.test.ts` fails until you do). `boot-ddl.ts` beside it adds the auth engine's hand-written tables (`auth-ddl.ts`). Still by hand: the Drizzle schemas (`<dialect>/schema/`), the additive `ALTER`s, an index on a column an `ALTER` adds (also named in `ddl-generator/left-out.ts`) and the core row types. The generator and `drizzle-kit` are development only and not published.
- `packages/db` (`@storyshelf/db`) holds the three dialects as subpaths `/sqlite`, `/postgres` and `/mysql` (`src/<dialect>/`, each with its own contract and migration tests) and their presets under each (`/sqlite/turso`, `/sqlite/better-sqlite3`, `/sqlite/bun-sqlite`, `/sqlite/d1`, `/postgres/pg`, `/postgres/neon`, …). Each driver is an optional peer that only its own subpath loads (`src/peer-isolation.test.ts`). Each dialect's `boot-ddl`, `schema` and `drizzle-factory` modules are internal and unpublished (ADR 0041 replaces them); auth's DDL-parity tests load the two `boot-ddl` modules by file. `src/lifecycle/` holds the build-retention operations Postgres and MySQL share, over the internal `Dialect` interface; each dialect's `lifecycle-dialect.ts` has its locks and transaction (ADR 0039). The package sits above core until #1242 inverts the layering (ADR 0049 amendment 2026-11-21).

## App convention (lives in `packages/app/src/`)

- One router module per area (`routers/builds.ts`, `routers/tokens.ts`, …).
- When a router exceeds ~150 LOC, split into `<area>.handlers.ts` (data loading,
  shared helpers, schemas) plus per-concern route modules (`settings-general.ts`,
  `settings-tokens.ts`, …) behind a thin `<area>.ts` composer that only calls
  the registrars. `routers/builds.ts` + `builds.handlers.ts` and `routers/settings*.ts`
  are the reference implementations.
- Pages follow the same rule: section components in `<page>-<section>.tsx`
  (`build-diff-header/nav/viewer/comments.tsx`), composed by a thin `<page>.tsx`.
- Storybook (`packages/app/.storybook/`, `src/**/*.stories.tsx`, `src/stories-fixtures/`) is the
  design-system showcase: every shared component and the key pages, light and dark, from the real
  source. `main.ts` aliases a few server-only modules to `.storybook/shims/` (store, csrf, icon sprite,
  Node built-ins); `render.tsx` renders JSX to HTML like `c.html()`; `page.tsx` shows a page's full
  document in a frame. It is a dev dependency only: `files` and `exports` are unchanged, nothing
  story-related is published, and `turbo verify` builds it (`build-storybook`).
- UI primitives live in `ui/` by family (`buttons`, `feedback`, `forms`, `layout`)
  behind the `ui/components.tsx` facade — import from the facade. `ui/` is presentational (no
  store, routers, middleware, pages or core models; `consistency.test.ts` enforces it). The
  app-coupled chrome lives in `shell/`: `DocumentLayout`, `csrfField`, the top bar,
  and the boot and client scripts.

## Test placement

- Unit: colocated `*.test.ts` next to sources (hermetic, `nub run test`).
- HTTP-level: `*.integration.test.ts` in the same dirs (fake capture runner, still hermetic).
- Real browser: `RUN_INTEGRATION=1` gates `test:integration` (Playwright + `fixtures/storybook-8` by default, `FIXTURE_DIR=` override).
- Test-only helpers live in `packages/core/src/test-helpers/` — never in shippable `src/` modules (R2 moves `capture/fake-adapters.ts` there).

## Security docs

- [`security/threat-model.md`](./security/threat-model.md): assets, actors, trust boundaries and abuse cases, each control with its file and test, and the ranked plan for the abuse-case tests (#1650). Update it with any change to a boundary.
- [`../SECURITY.md`](../SECURITY.md): reporting, scope and the tracked dependency advisories.

## Config ownership

| File                                  | Owns                                                                                                                                                                                                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json` (root)                 | Workspaces list, `catalog` pins (dev tools: TS, tsdown, vitest, oxlint/oxfmt, pino, yaml)                                                                                                                                                                   |
| `nub.jsonc`                           | `source` condition, isolated linker, public hoists                                                                                                                                                                                                          |
| `turbo.json`                          | `build → ^build`; `lint/test/test:integration` need `^build`; `verify = build+build-storybook+lint+test`                                                                                                                                                    |
| `config/tsconfig.base.json`           | Strict TS, `hono/jsx`, `customConditions: ["source"]`                                                                                                                                                                                                       |
| `config/tsdown.ts`                    | `libConfig` / `cliConfig`                                                                                                                                                                                                                                   |
| `.github/workflows/app-storybook.yml` | Dogfood: builds `packages/app`'s Storybook and uploads it to the demo project `storyshelf-ui` with the published CLI, like a customer (`packages/app/.storybook/storyshelf.json` holds url, slug, `untraced`); separate from `ci.yml` and the Fly demo seed |
| `.oxlintrc.json`                      | Rule-based lint (no per-file path exemptions)                                                                                                                                                                                                               |
| `scripts/`                            | Repository automation and tooling (`release.mjs`, `release-detect.mjs`, `version-packages.mjs`, `changeset-add.mjs`, `changeset-check.mjs`, `public-packages.mjs`, `npm-trust-all.mjs`)                                                                     |
