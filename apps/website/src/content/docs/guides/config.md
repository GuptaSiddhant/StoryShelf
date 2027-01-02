---
title: Configuration
description: Configure a StoryShelf server with one storyshelf.server.jsonc and the CLI with .storybook/storyshelf.json; where the file lives, what stays in the environment, and how to check it.
---

StoryShelf has two configurations. The **server** reads one file, `storyshelf.server.jsonc`, plus a few secrets from the environment. The **client** (the CLI in CI) reads `.storybook/storyshelf.json`, flags and `SHELF_*` variables; it is [below](#client-config-storybookstoryshelfjson).

## The config file

Every non-secret server setting lives in `storyshelf.server.jsonc` (ADR 0056). It is JSON with comments, so it is data you review in git, not code. The environment holds [only secrets, platform values, the file's location and a few switches](#environment-variables); each setting has exactly one home, never both.

```jsonc
// storyshelf.server.jsonc
{
  "$schema": "https://storyshelf.dev/schema/server/0.19.json",
  "publicBaseUrl": "https://shelf.example.com",
  "database": { "kind": "postgres", "poolMax": 10 }, // the URL and password: DATABASE_URL
  "storage": { "kind": "s3", "bucket": "acme-shelf" }, // credentials: the AWS SDK chain
  "storybookHosting": { "mode": "subdomain", "baseDomain": "stories.example.com" },
  "capture": { "concurrency": 2, "retries": 1 },
  "retention": { "purgeTtlDays": 30, "branchTtlDays": 14 },
  "trustProxy": 1,
}
```

- **Where it lives.** The first match wins: `SHELF_SERVER_CONFIG_JSON` (the content), `SHELF_SERVER_CONFIG` (a path), `/app/config/storyshelf.server.jsonc` in the image, then `./storyshelf.server.jsonc` beside a `create-storyshelf` project's `package.json`. No file is valid, because every setting has a default.
- **Editor completion.** The `$schema` line points at the JSON Schema for your release (one file per minor version); `npm create storyshelf` writes the right line. The schema is generated from the same registry as the [configuration reference](/guides/config-reference/), so completion, hover text and the reference never disagree.
- **Validation before anything starts.** An unknown key, a wrong type, a secret-shaped key (one of the secret names, or a key ending in `password`, `secret`, `token` or `privateKey`) and a URL that carries a credential (user info, or a query parameter such as `token` or `apikey`) refuse boot. The error names the key path, never the value. A key set in the file and by its old variable refuses boot too.
- **Pluggable parts** (`database`, `storage`, `remoteBrowsers`, `imageEngine`, notifiers) take a `kind` from a closed list, never a module name. In the stock image every kind's packages are installed; in a code project a missing package names the key that needed it and the install line. See [kinds](/guides/config-reference/#kinds-of-pluggable-parts).

### How each surface delivers the file

| Surface                            | How the file arrives                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Docker, Compose                    | A bind mount or volume at `/app/config/storyshelf.server.jsonc` ([Docker Compose](/guides/deployment/docker-compose/#settings))            |
| Kubernetes                         | The Helm chart's `config` value, rendered into a ConfigMap at the same path ([Kubernetes](/guides/deployment/kubernetes/#server-settings)) |
| AWS, GCP, Azure                    | The Terraform module's `config` object, passed as `SHELF_SERVER_CONFIG_JSON` ([AWS](/guides/deployment/aws/#server-settings-config))       |
| Fly, Render, Railway, DigitalOcean | A mounted file where the platform has one (Fly `[[files]]`), or the content in `SHELF_SERVER_CONFIG_JSON`                                  |
| `npm create storyshelf`            | `storyshelf.server.jsonc` beside `package.json`, read by `defineShelfInstance(async (env, file) => options)`                               |

`defineShelfInstance` receives the parsed file as its second argument and may override any key in code. Custom adapters, logic and per-environment branches belong there; moving from the image to a code project is copying the file, not translating variable names.

### Check it before you run it

```sh
storyshelf-server doctor        # validates the file and the settings, starts nothing
storyshelf-server config print  # every setting with its source: file, env or default
```

`config print` shows a secret only as `set` or `unset` and a URL as its origin, so its output is safe to paste into an issue:

```txt
# Config file: /app/config/storyshelf.server.jsonc
publicBaseUrl                        https://shelf.example.com  (file)
dataDir                              "/data"  (default)
secret                               set  (env SHELF_SECRET)
capture.concurrency                  2  (file)
```

Coming from environment variables? `storyshelf-server config migrate > storyshelf.server.jsonc` writes the file from the current environment and names the secret variables that stay (never their values). See the [upgrading guide](/guides/upgrading/#settings-move-to-storyshelfserverjsonc).

## Server config vs client config

This page's server half names the options of `createShelfApp` (`ShelfConfig`, `testing`, …). The stock image and a `create-storyshelf` project set the ones an operator tunes through the [config file](#the-config-file); each section below says which key. Options without a file key are set in code, in a project's `defineShelfInstance` function.

- **Client file** (`.storybook/storyshelf.json`): `slug`, `url`, `buildDir`, `buildCommand`, `buildScriptName`, `skip`, `affectedOnly`, `buildStats`, `skipUnchanged`, `untraced` — per-Storybook, committed, non-secret.
- **Server `ShelfConfig` / DB `projects`** (`core/src/config.ts:48`, `core/src/schema.ts:5`): `secret` (see [rotating it](/guides/deployment/secret-rotation/)), `previousSecret`, `migrateCredentialsOnBoot`, `scratchDir` (default `<os.tmpdir()>/storyshelf`), `purgeTtlDays`, `branchTtlDays`, `branchGcIntervalMs`, `maxUploadBytes`, `maxInlineUnzipSize`, `maxZipEntries`, `maxUnzippedBytes`, `viewports`, `browser` (per-project capture target: an engine the runner offers, or `<engine>@<name>`), `pixel_threshold`, `storybook_meta` (`framework/addons/storiesGlobs/packagePath` auto-detected at `create`).

Publishing a Storybook zip is bounded by three options (see [Published Storybook](/concepts/publishing/)):

- Request bodies: every route has a limit, and a request over it is answered `413` with `Request body too large`. Forms, pages and most API calls take 1 MiB. The CLI's build reports (`/dedup`, `/manifest`, `/affected`, `/usage`, `/builds/skipped`) take 32 MiB. One `/content` request takes `maxUploadBytes`, at most 512 MiB and never under 17 MiB (one CLI batch), so a single file larger than that is uploaded with `--zip`. The zip upload and the baseline import keep their own limits above.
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
- A process that renders (`testing.runner`) needs a long-running host. Boot throws on AWS Lambda (`AWS_LAMBDA_FUNCTION_NAME`), logs a warning on Vercel and Netlify, and throws when the database is the Cloudflare D1 preset. `SHELF_ALLOW_SERVERLESS=1` (an environment switch) overrides the host check (not the D1 one).

### Capture performance tuning

- `testing.concurrency` (a `createShelfApp` option, formerly `config.captureConcurrency`) or `capture.concurrency` (the config file) sets how many jobs this instance runs at once.
- The Playwright runner's own `concurrency` option pins how many pages render at once. Left unset, the runner starts from a CPU/memory-sized budget (Firefox and WebKit pages count as two Chromium slots) and adapts: it raises the limit while capture latency and event-loop lag stay flat, halves it on timeouts, and logs every change as `capture concurrency adjusted`.
- `testing.compare.threads` (a `createShelfApp` option) or `imageEngine.diffWorkers` (the config file) sets how many worker threads compare screenshots (default: CPU count minus one, minimum 1; the option wins over the file). `0` diffs on the main thread. The pool serves both capture and the re-diff endpoint, so it matters on servers that never render.

- `config.captureAssets.cacheMaxAgeSeconds` (`capture.assetCacheSeconds` in the config file; `0` to `3600`, default `0`) lets a remote browser's own cache keep a render's signed Storybook assets for that many seconds at most, never past the token's lifetime. It is off by default and trades faster long runs for the fact that revoked access cannot reclaim bytes already cached. See [Browser caching of capture assets](/guides/remote-browsers/#browser-caching-of-capture-assets-opt-in).

- `config.offline.maxOfflineDays` (`1` to `365`, default `30`) is how many days a device may keep serving an offline Storybook after its last successful sync; the offline sync answer hands it to the device. See [Install the app and keep Storybooks offline](/guides/installable-app/#private-projects-sign-out-and-maxofflinedays).
- `notifications.vapid.publicKey` and `notifications.vapid.subject` (config file) with `SHELF_VAPID_PRIVATE_KEY` (environment, a secret) turn on [web push](/guides/web-push/#operator-setup).

### Outbound URLs set by projects

`config.outbound` controls the URLs project admins configure (webhooks, Slack and Teams, GitLab hosts and the GitHub Enterprise Server API base). By default they must be `https` and resolve only to public addresses.

| Option       | Config file key       | What it does                                                                                                                                                     |
| ------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `allowHosts` | `outbound.allowHosts` | Exact hosts, or `host:port`, that may resolve to private addresses. A list in the file, for example `["gitlab.internal.example", "jira.internal.example:8443"]`. |
| `allowHttp`  | `outbound.allowHttp`  | `true` lets the hosts in `allowHosts` use plain `http`. Default `false`.                                                                                         |

- An entry is an exact host name, an IP address or `host:port` (an IPv6 address with a port goes in brackets: `[fd00::5]:8443`). A host without a port matches every port; `host:port` matches that port only. Wildcards, schemes (`https://`), paths, credentials and CIDR ranges are refused at startup. The error names the bad entry, not the whole value.
- A cloud metadata service is never reachable, even when listed: `169.254.169.254` (and the rest of `169.254.0.0/16`), `fd00:ec2::254`, `100.100.100.200` and `metadata.google.internal`. Listing one refuses startup, and a listed name that resolves to one is refused on every request.
- Plain `http` needs both settings: `allowHttp` opens no host by itself, and a listed host stays on `https` until `allowHttp` is `true`. Every other host stays on `https`. Before this release `allowHttp` allowed `http` for every host; `serve` now warns at startup when it is on and no host is listed.
- A redirect is checked again on every hop, so a listed host cannot redirect to a private address that is not listed.
- An explicit `config.outbound` in the instance's code options wins over the file's keys. `storyshelf-server serve` logs the effective list once at startup (`outbound allow-list`), as host names only.

This is the setting to change when a project admin sees "URL refused" for a self-hosted git host on a private network. Each entry widens what project-set URLs can reach, so list only the hosts projects need.

See [Security](/guides/security/#urls-that-projects-set).

### Operator limits in the config file

The limits operators tune are `ShelfConfig` options, and each has a key in the config file, so the Docker image, the Fly app, the Helm chart and the Terraform modules set them without code. `storyshelf-server` reads them for every instance it runs. An option set in the instance's code wins over its key, and a bad value refuses startup, naming the key and never the value.

| Option                             | Config file key                | What it does                                                                                                 |
| ---------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `purgeTtlDays`                     | `retention.purgeTtlDays`       | Days after which the daily sweep purges finished builds. Unset leaves the build purge off.                   |
| `branchTtlDays`                    | `retention.branchTtlDays`      | Days a branch's baselines are kept (default 30). `null` keeps them.                                          |
| `insightsTtlDays`                  | `retention.insightsTtlDays`    | Days insight rows are kept (default 180). `null` keeps them.                                                 |
| `aiUsageTtlDays`                   | `retention.aiUsageTtlDays`     | Days AI usage rows are kept (default 400). `null` keeps them.                                                |
| `expiredAuthTtlDays`               | `retention.expiredAuthTtlDays` | Days after expiry that session and verification rows are deleted (default 7). `null` keeps them.             |
| `maxUploadBytes`                   | `uploads.maxBytes`             | Largest upload, in bytes (default 1 GiB).                                                                    |
| `maxUnzippedBytes`                 | `uploads.maxUnzippedBytes`     | Most bytes an uploaded zip may expand to (default 2 GiB).                                                    |
| `maxZipEntries`                    | `uploads.maxZipEntries`        | Most entries an uploaded zip may hold (default 50000).                                                       |
| `supersedeOnCreate`                | `builds.supersedeOnCreate`     | `true` cancels in-flight builds that a new build supersedes, for projects with that on. Default `false`.     |
| `captureAssets.cacheMaxAgeSeconds` | `capture.assetCacheSeconds`    | Browser-private freshness of signed capture assets, `0` to `3600` seconds. Default `0` (`no-store`).         |
| `viewports`                        | `capture.viewports`            | Default viewports, a list of `{ name, width, height }` with unique names.                                    |
| `serverTiming`                     | `serverTiming`                 | `true` sends a `Server-Timing` header (total, database and storage time) on every response. Default `false`. |

Sizes are plain byte counts in the file (`524288000`, not `500MB`). Every key, with its type and default, is in the [configuration reference](/guides/config-reference/).

#### AI insights in the image

The product image builds AI insights (ADR 0016) from the file and one secret. They are **off** unless the provider's own `ANTHROPIC_API_KEY` is set in the environment; StoryShelf only checks that it is set and never reads, logs or echoes it. It must be a Console API key (`sk-ant-api…`); a Claude subscription or Claude Code OAuth token is not supported. With the key set the image has one `default` profile, text only (no screenshot is sent) and with thinking off. These keys tune it; a bad value refuses startup, naming the key, even while AI is off. Nothing is enabled for a project by itself: a site admin picks the profile under Project settings → AI. Set the key only with sign-in on, because without it any visitor could spend the budget.

| Config file key             | What it does                                                 |
| --------------------------- | ------------------------------------------------------------ |
| `ai.model`                  | The Anthropic model id. Default `claude-haiku-5-5`.          |
| `ai.dailyTokens`            | Tokens AI may spend a day across projects. Default `100000`. |
| `ai.callsPerProjectPerHour` | AI calls one project may make in an hour. Default `5`.       |

### Image engine

- `testing.images.engine` (a `createShelfApp` option) or `imageEngine.kind` (the config file) picks the PNG library for diffs, diff overlays, and AI thumbnails: `"pngjs"` (default, pure JavaScript, runs anywhere) or `"sharp"` (native, faster on large screenshots; install the optional `sharp` package). The option wins over the file. An unknown name fails at startup, and so does `"sharp"` without the package installed. See [Image engines](/guides/image-engines/).

### Public origin

Links built in the background (commit statuses, notification emails, and the [signed Storybook URLs](/guides/remote-browsers/#signed-storybook-urls) that remote browsers without a route back open) need the address people reach the server at. StoryShelf resolves it from a chain and never from the `Host` or `X-Forwarded-Host` of a request, which can be forged. **An address is used only once it is confirmed**: one you configured, one the platform states, or one a site admin confirmed. An address StoryShelf merely detected from a browser is a suggestion until then, and no link, notification or signed URL is built on it.

1. `publicBaseUrl` (a key of the config file), when set.
2. The platform's own address, read from its environment: Heroku (`HEROKU_APP_DEFAULT_DOMAIN_NAME`, needs the `runtime-dyno-metadata` Labs feature), Railway (`RAILWAY_PUBLIC_DOMAIN`), Vercel (`VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL`), Netlify (`URL`), Render (`RENDER_EXTERNAL_URL`), Fly.io (`FLY_APP_NAME`), Azure App Service (`WEBSITE_HOSTNAME`), Azure Container Apps (`CONTAINER_APP_NAME` with `CONTAINER_APP_ENV_DNS_SUFFIX`) and DigitalOcean App Platform (`APP_URL`). Cloud Run, AWS App Runner, Lambda function URLs and Cloudflare Workers publish none. This is the platform's domain, a working fallback but the wrong link behind a custom domain.
3. The address a site admin confirmed on **System → Server**. The page reports the `location.origin` it was opened with and the server stores the first one it hears in `site_settings`, but that address stays **unconfirmed** and unused until the admin presses **Confirm** (or types another address and saves it) in **System → Public origin**; the page then says "Public origin detected, not confirmed. Confirm it to enable notifications and signed Storybook URLs". An admin can also forget it. With authentication off there is no admin, so nothing is learnt.

So a first deploy needs no redeploy to learn its URL: open **System** once and confirm the address. While nothing is confirmed, **notifications are paused**: no commit status, pull-request comment, chat, email or log message is sent (every one carries a link), no channel is marked as failing, and **System**, the project's notification settings and your profile say "Notifications are paused until a public URL is set". Once an admin confirms an origin, the builds still pending or in review are shown again; with `publicBaseUrl` set at start-up the git statuses and pull-request comments of those builds (the newest 25 per project) are requested again once the server is ready, and chat, email and alerts resume with the next state change. Capture targets that reach the Storybook by URL stay unavailable.

**Authentication is the one exception.** The OAuth callback URLs (`/connections/<service>/callback`) and the `/.well-known/openid-configuration` helper are interactive and belong to the request in front of them, so they use the confirmed origin when there is one and otherwise the address the request itself came in on. Nothing that outlives the request (a link in an email or status, a signed URL) ever does. Pin `publicBaseUrl` when a custom domain fronts the app.

## Environment variables

The environment holds four kinds of value, and only these:

- **Secrets**, under fixed names: `SHELF_SECRET`, `SHELF_SECRET_PREVIOUS`, `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`, `SHELF_OIDC_CLIENT_SECRET`, `SHELF_SMTP_PASS`, `SHELF_SES_SMTP_PASS`, `SHELF_GITHUB_APP_PRIVATE_KEY`, `SHELF_GITLAB_TOKEN`, `SHELF_FIGMA_CLIENT_SECRET`, `SHELF_VAPID_PRIVATE_KEY`, `SHELF_REMOTE_BROWSER_TOKEN`, `SHELF_REMOTE_BROWSER_ENDPOINT` (an endpoint URL can carry a credential), `SHELF_AZURE_CONNECTION_STRING` and the provider's own `ANTHROPIC_API_KEY`. The list is closed and the [configuration reference](/guides/config-reference/#secrets-in-the-environment) is generated from it. `SHELF_GITHUB_APP_PRIVATE_KEY` and `SHELF_GITLAB_TOKEN` also take a `_FILE` variant that names a mounted file.
- **Platform-injected values**, whatever their name: `PORT`, `DATABASE_URL` (which carries a password), `AWS_*` and the cloud SDK chains.
- **The file's location**: `SHELF_SERVER_CONFIG` (path) or `SHELF_SERVER_CONFIG_JSON` (content, for platforms without file mounts). Setting both refuses boot.
- **Break-glass switches** an operator must flip without a commit: `SHELF_LOG_LEVEL`, `SHELF_SWITCH_STORIES_VETO`, `SHELF_SECRET_MIGRATE` and `SHELF_ALLOW_SERVERLESS`.

Every other server `SHELF_*` name was removed: the stock image and `storyshelf-server` refuse to start while one is set, naming the key it moved to. The CLI keeps its own `SHELF_URL`, `SHELF_TOKEN` and `SHELF_SLUG` as a client in CI. A name is unprefixed only when a platform, SDK or specification defines it and StoryShelf reads it with that meaning, such as `PORT`, `DATABASE_URL`, `AWS_REGION` or `OTEL_EXPORTER_OTLP_ENDPOINT`. The [upgrading guide](/guides/upgrading/#settings-move-to-storyshelfserverjsonc) has the table of removed names.

### Your own adapters

`database`, `storage`, `testing.runner`, `notifications.notifiers` and `design` take adapters, and none of them has to be a built-in. [Write your own adapter](/guides/custom-adapters/) shows the contract, two tested examples and how to package one.

### Embedding and bundling

If you build your own entry or bundle `@storyshelf/core`, see [Settings and bundling in your own assembly](/guides/deployment/cloud/#settings-and-bundling-in-your-own-assembly): it shows how a code project receives the parsed file, and the `jsonc-parser` alias a bundler needs.

## Client config: `.storybook/storyshelf.json`

The CLI is configured in layers: **flags > env > file > defaults**. Most teams keep a committed `.storybook/storyshelf.json` for non-secret values (`slug`, `url`, `buildDir`) and pass `token`, `sha`, `branch` via CI env.

### File: `.storybook/storyshelf.json`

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

### Precedence

```
flags (--url/--slug/--build-dir) > env (SHELF_URL/SLUG/TOKEN) > file (.storybook/storyshelf.json) > defaults (storybook-static, build-storybook)
```

- `token` **never** stored in file — a `token` key is refused with an error. Use `SHELF_TOKEN` (project) or `SHELF_ADMIN_TOKEN` (site-admin for `create`/`purge`); `--token` works but warns, because arguments show in the process list.
- `sha`/`branch` resolve per field as flags > the CI provider (on a pull request the PR head, not the merge commit; see [Where the commit and branch come from](/guides/cli/client/#where-the-commit-and-branch-come-from)) > local git (`rev-parse HEAD`, current branch) > synthesized local identity (`local-<random>` on branch `local`). No git, no flags, no env still uploads — see [Uploading without git](/guides/without-git/). For gitless pipelines, pass explicit values per run (e.g. `--sha <run-id> --branch staging`); each unique sha chains baselines normally.

### Monorepo

One file **per Storybook** (`1 project = 1 Storybook`):

```
apps/app/.storybook/storyshelf.json: { "slug": "app", "url": "https://shelf.example.com", "buildDir": "../../dist/storybook-app" }
packages/ds/.storybook/storyshelf.json: { "slug": "design-system", "buildDir": "../../dist/storybook-ds" }
```

Each upload resolves `packagePath` (`relative(cwd, dirname(.storybook))`) and is independent.

### Build before upload

`storyshelf upload` (and `storyshelf` with no args defaults to `upload` when config exists, else shows help to run `init`):

1. `skip` glob matches `branch` → exit 0, no `POST`.
2. `buildDir` missing or empty or `--force-build` → run `buildCommand` or the detected package runner's script invocation (`npm run <buildScriptName> -- --output-dir <buildDir>`; `pnpm`/`bun`/`nub run <buildScriptName> --output-dir <buildDir>`; `yarn <buildScriptName> --output-dir <buildDir>`) with `STORYBOOK_BUILD_STORIES_JSON=true` (so Storybook emits `stories.json` with `parameters` for per-story controls like `disableSnapshot`/`flakyTest` — see **Interaction testing**). The runner is detected from the invoking agent env, then the `packageManager` field, then lockfiles (`nub.lock`, `bun.lockb`/`bun.lock`, `pnpm-lock.yaml`, `yarn.lock`, `package-lock.json`), defaulting to `npm`. Deno is not detected: a `packageManager: "deno@…"` field and `deno.lock` are ignored, so the runner comes from the agent env or another lockfile, and is `npm` only when none matches. If you build with Deno, set `buildCommand` explicitly.
3. `zip.addLocalFolder(buildDir)` → `POST /api/v1/projects/{slug}/builds`.

### Validation

File is validated by the CLI's config parser (`cli/src/config.ts`): unknown keys are ignored, and any present-but-invalid field (`url` shape, `buildCommand`+`buildScriptName` together, non-boolean `affectedOnly` or `buildStats`, malformed `untraced`) invalidates the whole file — `upload` then errors on the missing `slug`/`url` with a helpful message.

### Editor support (`$schema`)

`storyshelf init` stamps a `$schema` pointer into new configs for autocomplete, hover docs, and inline validation:

- **Installed in the project** (`storyshelf` in a `node_modules` folder of the project or a parent): a path relative to the config file, e.g. `"../node_modules/storyshelf/schema/storyshelf-config.json"` — exact version match, works offline.
- **Otherwise** (global install, `npx`, whose cache path is machine-specific): a versioned URL, e.g. `"https://unpkg.com/storyshelf@0.5.2/schema/storyshelf-config.json"` (unversioned `…/storyshelf/schema/…` when the version is unknown).

`storyshelf create` and config merges preserve an existing stamp; `init` refreshes it. To add it to an existing file by hand, use either form above. The schema ships inside the CLI package, so it always describes the parser that enforces it.

### Examples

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
