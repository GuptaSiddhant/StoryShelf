---
title: Configuration
description: Configure StoryShelf via .storybook/storyshelf.json, flags, and env vars — precedence, monorepo, and examples.
---

StoryShelf is configured in layers: **flags > env > file > defaults**. Most teams keep a committed `.storybook/storyshelf.json` for non-secret values (`slug`, `url`, `buildDir`) and pass `token`, `sha`, `branch` via CI env.

## File: `.storybook/storyshelf.json`

Created by `storyshelf init` or `storyshelf create` (both fail if `.storybook/main.*` is missing):

```json
{
  "slug": "my-design-system",
  "url": "https://shelf.example.com",
  "buildDir": "storybook-static",
  "buildCommand": "npm run build-storybook -- --output-dir storybook-static",
  "buildScriptName": "build-storybook",
  "skip": "main",
  "affectedOnly": true,
  "untraced": ["**/*.generated.ts"]
}
```

| Field             | CLI flag                     | Env fallback             | Description                                                                                                                            |
| ----------------- | ---------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `slug`            | `--slug`                     | `SHELF_SLUG`             | Project slug (required)                                                                                                                |
| `url`             | `--url`                      | `SHELF_URL`              | Server URL                                                                                                                             |
| `buildDir`        | `--build-dir` / `-d`         | —                        | Built Storybook directory (default `storybook-static`). If missing or empty, `upload` will build                                       |
| `buildCommand`    | `--build-command`            | —                        | Custom build command (e.g. `nx run app:build-storybook`). Mutually exclusive with `buildScriptName`                                    |
| `buildScriptName` | `--build-script-name` / `-b` | —                        | package script to run (default `build-storybook`)                                                                                      |
| `skip`            | `--skip`                     | —                        | Glob to skip upload (e.g. `"main"`, `"release/*"`). `branch` matched via `picomatch`; when matched `upload` exits 0 without `POST`     |
| `affectedOnly`    | `--full` (opt-out)           | `SHELF_FULL=1` (opt-out) | Render only impacted stories (default `true`). See [Affected capture](/concepts/affected-capture/)                                     |
| `buildStats`      | `--no-build-stats` (opt-out) | —                        | Append `--stats-json` to the build script when affected capture is on (default `true`). Set `false` for a script that rejects the flag |
| `untraced`        | `--untraced` (union)         | —                        | Trace exclusions, combined with `--untraced` flags. See [Affected capture](/concepts/affected-capture/)                                |

**Note:** `buildDir` default is Storybook's default `storybook-static` unless `buildDir` is set in file. `buildCommand` and `buildScriptName` are mutually exclusive (validated by `zod` `refine`).

### Custom config path

Use a non-standard location:

```bash
storyshelf upload --config ./config/storyshelf.json
# or
storyshelf upload -c ./my-config.json
# also:
storyshelf init --config ./config/storyshelf.json --url https://... --slug my-app
```

`--config/-c` overrides `.storybook/storyshelf.json` for `loadStorybookConfig(cwd, customPath)`.

## Precedence

```
flags (--url/--slug/--build-dir) > env (SHELF_URL/SLUG/TOKEN) > file (.storybook/storyshelf.json) > defaults (storybook-static, build-storybook)
```

- `token` **never** stored in file — a `token` key is refused with an error. Use `SHELF_TOKEN` (project) or `SHELF_ADMIN_TOKEN` (site-admin for `create`/`purge`); `--token` works but warns, because arguments show in the process list.
- `sha`/`branch` resolve per field as flags > the CI provider (on a pull request the PR head, not the merge commit; see [Where the commit and branch come from](/guides/cli/client/#where-the-commit-and-branch-come-from)) > local git (`rev-parse HEAD`, current branch) > synthesized local identity (`local-<random>` on branch `local`). No git, no flags, no env still uploads — see [Uploading without git](/guides/without-git/). For gitless pipelines, pass explicit values per run (e.g. `--sha <run-id> --branch staging`); each unique sha chains baselines normally.

## Monorepo

One file **per Storybook** (`1 project = 1 Storybook`):

```
apps/app/.storybook/storyshelf.json: { "slug": "app", "url": "https://shelf.example.com", "buildDir": "../../dist/storybook-app" }
packages/ds/.storybook/storyshelf.json: { "slug": "design-system", "buildDir": "../../dist/storybook-ds" }
```

Each upload resolves `packagePath` (`relative(cwd, dirname(.storybook))`) and is independent.

## Build before upload

`storyshelf upload` (and `storyshelf` with no args defaults to `upload` when config exists, else shows help to run `init`):

1. `skip` glob matches `branch` → exit 0, no `POST`.
2. `buildDir` missing or empty or `--force-build` → run `buildCommand` or the detected package runner's script invocation (`npm run <buildScriptName> -- --output-dir <buildDir>`; `pnpm`/`bun`/`nub run <buildScriptName> --output-dir <buildDir>`; `yarn <buildScriptName> --output-dir <buildDir>`) with `STORYBOOK_BUILD_STORIES_JSON=true` (so Storybook emits `stories.json` with `parameters` for per-story controls like `disableSnapshot`/`flakyTest` — see **Interaction testing**). The runner is detected from the invoking agent env, then the `packageManager` field, then lockfiles (`nub.lock`, `bun.lockb`/`bun.lock`, `pnpm-lock.yaml`, `yarn.lock`, `package-lock.json`), defaulting to `npm`. Deno is not detected: a `packageManager: "deno@…"` field and `deno.lock` are ignored, so the runner comes from the agent env or another lockfile, and is `npm` only when none matches. If you build with Deno, set `buildCommand` explicitly.
3. `zip.addLocalFolder(buildDir)` → `POST /api/v1/projects/{slug}/builds`.

## Server config vs client config

- **Client file** (`.storybook/storyshelf.json`): `slug`, `url`, `buildDir`, `buildCommand`, `buildScriptName`, `skip`, `affectedOnly`, `buildStats`, `skipUnchanged`, `untraced` — per-Storybook, committed, non-secret.
- **Server `ShelfConfig` / DB `projects`** (`core/src/config.ts:48`, `core/src/schema.ts:5`): `secret` (see [rotating it](/guides/deployment/secret-rotation/)), `previousSecret`, `migrateCredentialsOnBoot`, `scratchDir` (default `<os.tmpdir()>/storyshelf`), `purgeTtlDays`, `branchTtlDays`, `branchGcIntervalMs`, `maxUploadBytes`, `maxInlineUnzipSize`, `maxZipEntries`, `maxUnzippedBytes`, `viewports`, `browser` (per-project capture target: an engine the runner offers, or `<engine>@<name>`), `pixel_threshold`, `storybook_meta` (`framework/addons/storiesGlobs/packagePath` auto-detected at `create`).

Publishing a Storybook zip is bounded by three options (see [Published Storybook](/concepts/publishing/)):

- `maxInlineUnzipSize` (default 50 MB): zips up to this many bytes are extracted inline in the upload request, so the Storybook is live when the upload returns. Larger zips are published by a background `publish` job on any instance with a database; on a serverless host they are refused with `413`, pointing to the file-by-file upload route (`/dedup`, `/content`, `/manifest`). `0` sends every zip to a job. The size is counted while streaming, not from `Content-Length`.
- `maxZipEntries` (default 50 000): the most entries a zip may hold.
- `maxUnzippedBytes` (default 2 GiB): the most uncompressed bytes a zip may expand to, counted while extracting.

An inline zip over an extraction cap, with an absolute or `..` path, or malformed is rejected with `422`; a background publish failure fails the build. `scratchDir` now always defaults to `<os.tmpdir()>/storyshelf`, since publishing extracts zips there with or without `testing`.

### The `testing` option and hosting only

`createShelfApp` takes one umbrella option, `testing`. Set, it turns on capture, compare, baselines and the `<prefix>/testing` status; absent, the instance **hosts Storybooks only** (see [Hosting only](/concepts/hosting-only/)).

```ts
createShelfApp({ database, storage }); // hosting only
createShelfApp({ database, storage, testing: { runner, compare: { threads: 2 }, concurrency: 2 } });
```

- Enabling `testing` requires a long-running server (a container, VM, Fly Machine or Kubernetes pod); a serverless deployment can host Storybooks only, by leaving `testing` unset. See [Capture](/concepts/capture/#requires-a-long-running-server) and [Hosting only](/concepts/hosting-only/).
- `testing` needs `runner`, or `queue` to hand jobs to a queue that something else consumes; `testing: {}` fails at boot.
- `testing.storybookUrlRateLimit` (requests per minute per client IP, default `6000`) caps the signed Storybook URL route a remote browser that cannot route back reads through; it needs a `secret` and a [public origin](#public-origin). How long such a URL stays valid is derived from the build's size and can be set per project (**Settings → Capture**). See [Signed Storybook URLs](/guides/remote-browsers/#signed-storybook-urls).
- `compare`, `images`, `concurrency`, `retries`, `leaseSeconds`, `maxJobSeconds`, `shardSize`, `storybookUrlRateLimit`, `workerEntry`, `mode` and `queue` all live under `testing`; they are unreachable without it.
- `testing.leaseSeconds` (default `300`, five minutes) is how long a running job may go without a renewal before another instance claims it again. A running job renews its lease on a timer (every 30 s, or a third of a shorter lease) and on progress, so a stage that prints nothing is not redelivered while its process lives; a crashed instance's jobs are recovered once the lease runs out, so a shorter lease recovers crashes sooner. It applies to the database queue only. Retried jobs become visible after their backoff plus the consumer's poll latency; there is no wake timer, so a delayed retry may start a few seconds after its backoff elapses.
- `testing.maxJobSeconds` (default `7200`, two hours) bounds one job's wall-clock time (at most `2147483`, about 24 days). Past it the job's lease is no longer renewed and its work is aborted; the lease then runs out and the job is retried or, on its last attempt, failed (a capture build ends `failed`, never `cancelled`).
- Captures queue on the database (`capture_jobs`), and every instance with `testing` consumes them. `testing.retries` (default `2`, so three attempts) is the one retry limit for failed attempts, lost leases and forked-child crashes. `testing` requires a `runner` and there is no queue option. See [Capture](/concepts/capture/#the-job-queue).
- `config.scratchDir` stays in `config`, because publishing uses it too.
- Routes for capture, compare and baselines answer `404` without `testing`; the navigation hides them; the System page and `storyshelf upload` say the instance is hosting only.
- A process that renders (`testing.runner`) needs a long-running host. Boot throws on AWS Lambda (`AWS_LAMBDA_FUNCTION_NAME`), logs a warning on Vercel and Netlify, and throws when the database is the Cloudflare D1 preset. `SHELF_ALLOW_SERVERLESS=1` overrides the host check (not the D1 one).

### Capture performance tuning

- `testing.concurrency` (a `createShelfApp` option, formerly `config.captureConcurrency`) sets how many jobs this instance runs at once.
- The Playwright runner's own `concurrency` option pins how many pages render at once. Left unset, the runner starts from a CPU/memory-sized budget (Firefox and WebKit pages count as two Chromium slots) and adapts: it raises the limit while capture latency and event-loop lag stay flat, halves it on timeouts, and logs every change as `capture concurrency adjusted`.
- `testing.compare.threads` (a `createShelfApp` option) or `SHELF_DIFF_WORKERS` sets how many worker threads compare screenshots (default: CPU count minus one, minimum 1; the option wins over the variable). `0` diffs on the main thread. The pool serves both capture and the re-diff endpoint, so it matters on servers that never render.

- `config.captureAssets.cacheMaxAgeSeconds` (`0` to `3600`, default `0`) lets a remote browser's own cache keep a render's signed Storybook assets for that many seconds at most, never past the token's lifetime. It is off by default and trades faster long runs for the fact that revoked access cannot reclaim bytes already cached. See [Browser caching of capture assets](/guides/remote-browsers/#browser-caching-of-capture-assets-opt-in).

- `config.offline.maxOfflineDays` (`1` to `365`, default `30`) is how many days a device may keep serving an offline Storybook after its last successful sync; the offline sync answer hands it to the device. See [Install the app and keep Storybooks offline](/guides/installable-app/#private-projects-sign-out-and-maxofflinedays).
- `SHELF_VAPID_PUBLIC_KEY`, `SHELF_VAPID_PRIVATE_KEY` and `SHELF_VAPID_SUBJECT` (environment) turn on [web push](/guides/web-push/#operator-setup). The private key is a secret.

### Outbound URLs set by projects

`config.outbound` controls the URLs project admins configure (webhooks, Slack and Teams, GitLab hosts and the GitHub Enterprise Server API base). By default they must be `https` and resolve only to public addresses.

| Option       | Variable                     | What it does                                                                                                                                                           |
| ------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `allowHosts` | `SHELF_OUTBOUND_ALLOW_HOSTS` | Exact hosts, or `host:port`, that may resolve to private addresses. The variable is comma-separated, for example `gitlab.internal.example,jira.internal.example:8443`. |
| `allowHttp`  | `SHELF_OUTBOUND_ALLOW_HTTP`  | `true` lets the hosts in `allowHosts` use plain `http`. Default `false`.                                                                                               |

- An entry is an exact host name, an IP address or `host:port` (an IPv6 address with a port goes in brackets: `[fd00::5]:8443`). A host without a port matches every port; `host:port` matches that port only. Wildcards, schemes (`https://`), paths, credentials and CIDR ranges are refused at startup. The error names the bad entry, not the whole value.
- A cloud metadata service is never reachable, even when listed: `169.254.169.254` (and the rest of `169.254.0.0/16`), `fd00:ec2::254`, `100.100.100.200` and `metadata.google.internal`. Listing one refuses startup, and a listed name that resolves to one is refused on every request.
- Plain `http` needs both settings: `allowHttp` opens no host by itself, and a listed host stays on `https` until `allowHttp` is `true`. Every other host stays on `https`. Before this release `allowHttp` allowed `http` for every host; `serve` now warns at startup when it is on and no host is listed.
- A redirect is checked again on every hop, so a listed host cannot redirect to a private address that is not listed.
- An explicit `config.outbound` in the instance's code options wins; the variables are then ignored, with a warning, but still checked. `storyshelf-server serve` logs the effective list once at startup (`outbound allow-list`), as host names only.

This is the setting to change when a project admin sees "URL refused" for a self-hosted git host on a private network. Each entry widens what project-set URLs can reach, so list only the hosts projects need.

See [Security](/guides/security/#urls-that-projects-set).

### Operator limits as environment variables

Limits operators tune are `ShelfConfig` options, and each has a `SHELF_*` variable so the Docker image, the Fly app and the Terraform modules can set them without code. `storyshelf-server` reads them for every instance it runs. An option set in the instance's code wins over its variable (the variable is then ignored, with a warning, but still checked), and a bad value refuses startup, naming the variable and never its value. `serve` logs which variables it applied, by name only.

| Option                             | Variable                            | What it does                                                                                                   |
| ---------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `purgeTtlDays`                     | `SHELF_PURGE_TTL_DAYS`              | Days after which the daily sweep purges finished builds. Unset leaves the build purge off.                      |
| `branchTtlDays`                    | `SHELF_BRANCH_TTL_DAYS`             | Days a branch's baselines are kept (default 30). `off` keeps them.                                              |
| `insightsTtlDays`                  | `SHELF_INSIGHTS_TTL_DAYS`           | Days insight rows are kept (default 180). `off` keeps them.                                                     |
| `aiUsageTtlDays`                   | `SHELF_AI_USAGE_TTL_DAYS`           | Days AI usage rows are kept (default 400). `off` keeps them.                                                    |
| `expiredAuthTtlDays`               | `SHELF_EXPIRED_AUTH_TTL_DAYS`       | Days after expiry that session and verification rows are deleted (default 7). `off` keeps them.                 |
| `maxUploadBytes`                   | `SHELF_MAX_UPLOAD_BYTES`            | Largest upload, in bytes or with a unit such as `500MB`.                                                        |
| `maxUnzippedBytes`                 | `SHELF_MAX_UNZIPPED_BYTES`          | Most bytes an uploaded zip may expand to (default 2 GiB), same units.                                           |
| `maxZipEntries`                    | `SHELF_MAX_ZIP_ENTRIES`             | Most entries an uploaded zip may hold (default 50000).                                                          |
| `supersedeOnCreate`                | `SHELF_SUPERSEDE_ON_CREATE`         | `true` cancels in-flight builds that a new build supersedes, for projects with that on. Default `false`.        |
| `captureAssets.cacheMaxAgeSeconds` | `SHELF_CAPTURE_ASSET_CACHE_SECONDS` | Browser-private freshness of signed capture assets, `0` to `3600` seconds. Default `0` (`no-store`).            |
| `viewports`                        | `SHELF_DEFAULT_VIEWPORTS`           | Default viewports, `name:WIDTHxHEIGHT` comma-separated, for example `desktop:1280x800,mobile:375x667`.          |
| `serverTiming`                     | `SHELF_SERVER_TIMING`               | `true` sends a `Server-Timing` header (total, database and storage time) on every response. Default `false`.     |

Sizes accept a plain byte count or a number with a unit: `KB`, `MB`, `GB`, `TB` are powers of 1000 and `KiB`, `MiB`, `GiB`, `TiB` powers of 1024 (`2GiB`, `1.5GB`). The Terraform modules take the limits above through `operator_settings`, except `SHELF_SERVER_TIMING`.

#### AI insights in the image

The product image builds AI insights (ADR 0016) from the environment. They are **off** unless the provider's own `ANTHROPIC_API_KEY` is set; StoryShelf only checks that it is set and never reads, logs or echoes it. It must be a Console API key (`sk-ant-api…`); a Claude subscription or Claude Code OAuth token is not supported. With the key set the image has one `default` profile, text only (no screenshot is sent) and with thinking off. These variables tune it; a bad value refuses startup, naming the variable, even while AI is off. Nothing is enabled for a project by itself: a site admin picks the profile under Project settings → AI. Set the key only with sign-in on, because without it any visitor could spend the budget.

| Variable                              | What it does                                                    |
| ------------------------------------- | --------------------------------------------------------------- |
| `SHELF_AI_MODEL`                      | The Anthropic model id. Default `claude-haiku-5-5`.             |
| `SHELF_AI_DAILY_TOKENS`               | Tokens AI may spend a day across projects. Default `100000`.    |
| `SHELF_AI_CALLS_PER_PROJECT_PER_HOUR` | AI calls one project may make in an hour. Default `5`.          |

### Image engine

- `testing.images.engine` (a `createShelfApp` option) or `SHELF_IMAGE_ENGINE` picks the PNG library for diffs, diff overlays, and AI thumbnails: `"pngjs"` (default, pure JavaScript, runs anywhere) or `"sharp"` (native, faster on large screenshots; install the optional `sharp` package). The option wins over the variable. An unknown name fails at startup, and so does `"sharp"` without the package installed. See [Image engines](/guides/image-engines/).

### Public origin

Links built in the background (commit statuses, notification emails, and the [signed Storybook URLs](/guides/remote-browsers/#signed-storybook-urls) that remote browsers without a route back open) need the address people reach the server at. StoryShelf resolves it from a chain and never from the `Host` or `X-Forwarded-Host` of a request, which can be forged. **An address is used only once it is confirmed**: one you configured, one the platform states, or one a site admin confirmed. An address StoryShelf merely detected from a browser is a suggestion until then, and no link, notification or signed URL is built on it.

1. `publicBaseUrl` (`SHELF_PUBLIC_BASE_URL` in the scaffolds), when set.
2. The platform's own address, read from its environment: Heroku (`HEROKU_APP_DEFAULT_DOMAIN_NAME`, needs the `runtime-dyno-metadata` Labs feature), Railway (`RAILWAY_PUBLIC_DOMAIN`), Vercel (`VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL`), Netlify (`URL`), Render (`RENDER_EXTERNAL_URL`), Fly.io (`FLY_APP_NAME`), Azure App Service (`WEBSITE_HOSTNAME`), Azure Container Apps (`CONTAINER_APP_NAME` with `CONTAINER_APP_ENV_DNS_SUFFIX`) and DigitalOcean App Platform (`APP_URL`). Cloud Run, AWS App Runner, Lambda function URLs and Cloudflare Workers publish none. This is the platform's domain, a working fallback but the wrong link behind a custom domain.
3. The address a site admin confirmed on **System → Server**. The page reports the `location.origin` it was opened with and the server stores the first one it hears in `site_settings`, but that address stays **unconfirmed** and unused until the admin presses **Confirm** (or types another address and saves it) in **System → Public origin**; the page then says "Public origin detected, not confirmed. Confirm it to enable notifications and signed Storybook URLs". An admin can also forget it. With authentication off there is no admin, so nothing is learnt.

So a first deploy needs no redeploy to learn its URL: open **System** once and confirm the address. While nothing is confirmed, **notifications are paused**: no commit status, pull-request comment, chat, email or log message is sent (every one carries a link), no channel is marked as failing, and **System**, the project's notification settings and your profile say "Notifications are paused until a public URL is set". Once an admin confirms an origin, the builds still pending or in review are shown again; with `SHELF_PUBLIC_BASE_URL` set at start-up the git statuses and pull-request comments of those builds (the newest 25 per project) are requested again once the server is ready, and chat, email and alerts resume with the next state change. Capture targets that reach the Storybook by URL stay unavailable.

**Authentication is the one exception.** The OAuth callback URLs (`/connections/<service>/callback`) and the `/.well-known/openid-configuration` helper are interactive and belong to the request in front of them, so they use the confirmed origin when there is one and otherwise the address the request itself came in on. Nothing that outlives the request (a link in an email or status, a signed URL) ever does. Pin `SHELF_PUBLIC_BASE_URL` when a custom domain fronts the app.

## Environment variables

StoryShelf's own settings are `SHELF_*` variables (`SHELF_SECRET`, `SHELF_PUBLIC_BASE_URL`, `SHELF_TOKEN`, …). A name is unprefixed only when a platform, SDK or specification defines it and StoryShelf reads it with that meaning, such as `PORT`, `DATABASE_URL`, `AWS_REGION` or `OTEL_EXPORTER_OTLP_ENDPOINT`. The names from before 0.15 (`SECRET`, `ADMIN_TOKEN`, `STORYSHELF_URL`, …) are not read: the server, the CLI and the MCP server refuse to start while one is set, naming each with its new name and never a value. When another service sets one of those generic names for itself, `SHELF_ALLOW_OLD_NAMES=1` lets StoryShelf start with one warning, still ignoring them; this guard is removed in the first release of 2027. The [upgrading guide](/guides/upgrading/#storyshelfs-environment-variables-use-the-shelf_-prefix) has the full table.

### Your own adapters

`database`, `storage`, `testing.runner`, `notifications.notifiers` and `design` take adapters, and none of them has to be a built-in. [Write your own adapter](/guides/custom-adapters/) shows the contract, two tested examples and how to package one.

## Validation

File is validated by the CLI's config parser (`cli/src/config.ts`): unknown keys are ignored, and any present-but-invalid field (`url` shape, `buildCommand`+`buildScriptName` together, non-boolean `affectedOnly` or `buildStats`, malformed `untraced`) invalidates the whole file — `upload` then errors on the missing `slug`/`url` with a helpful message.

## Editor support (`$schema`)

`storyshelf init` stamps a `$schema` pointer into new configs for autocomplete, hover docs, and inline validation:

- **Installed in the project** (`storyshelf` in a `node_modules` folder of the project or a parent): a path relative to the config file, e.g. `"../node_modules/storyshelf/schema/storyshelf-config.json"` — exact version match, works offline.
- **Otherwise** (global install, `npx`, whose cache path is machine-specific): a versioned URL, e.g. `"https://unpkg.com/storyshelf@0.5.2/schema/storyshelf-config.json"` (unversioned `…/storyshelf/schema/…` when the version is unknown).

`storyshelf create` and config merges preserve an existing stamp; `init` refreshes it. To add it to an existing file by hand, use either form above. The schema ships inside the CLI package, so it always describes the parser that enforces it.

## Examples

```bash
# 1. Scaffold server
npx create-storyshelf --dir ./my-shelf

# 2. Init client config (fails if .storybook/main.* missing, prompts if flags missing)
storyshelf init --url https://shelf.example.com --slug my-app
storyshelf init # prompts for url/slug, shows detected framework • addons

# 3. Create project on server (requires admin token, auto-detects git + storybookMeta, writes config)
storyshelf create --url https://shelf.example.com --name "My App" --token $SHELF_ADMIN_TOKEN

# 4. Upload (explicit)
storyshelf upload --token $SHELF_TOKEN --sha $GITHUB_SHA --branch $GITHUB_REF_NAME
# with config present, url/slug/buildDir omitted — also `storyshelf` with no args defaults to upload
```
