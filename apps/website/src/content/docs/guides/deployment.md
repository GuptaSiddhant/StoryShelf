---
title: Deployment
description: Deploy StoryShelf with Docker, subdomains, and auth.
---

## One config file

Every non-secret server setting lives in one file, `storyshelf.server.jsonc` (ADR 0056): JSON with comments, so it is data you can review in git, with a [JSON Schema](/guides/config/#the-config-file) for editor completion. The environment keeps four kinds of value: secrets (`SHELF_SECRET`, `SHELF_ADMIN_PASSWORD`, …), values the platform injects (`PORT`, `DATABASE_URL`, `AWS_*`), the file's location (`SHELF_SERVER_CONFIG`, `SHELF_SERVER_CONFIG_JSON`) and a few break-glass switches (`SHELF_LOG_LEVEL`, `SHELF_SECRET_MIGRATE`, `SHELF_ALLOW_SERVERLESS`). Each surface delivers the same file:

| Surface                             | How the file arrives                                                                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker, Compose                     | A bind mount or volume at `/app/config/storyshelf.server.jsonc` ([Docker Compose](/guides/deployment/docker-compose/#settings))                    |
| Kubernetes                          | The Helm chart's `config` value, rendered into a ConfigMap and mounted at that path ([Kubernetes](/guides/deployment/kubernetes/#server-settings)) |
| AWS, GCP, Azure                     | The Terraform module's `config` object, passed as `SHELF_SERVER_CONFIG_JSON` ([AWS](/guides/deployment/aws/#server-settings-config))               |
| Fly, Render, Railway and other PaaS | A mounted file where the platform has one (Fly `[[files]]`), or the content in `SHELF_SERVER_CONFIG_JSON`                                          |
| `npm create storyshelf` project     | `storyshelf.server.jsonc` beside `package.json`, read by `defineShelfInstance(async (env, file) => options)`                                       |

`storyshelf-server doctor` checks the file and the settings without starting anything, and `storyshelf-server config print` shows the effective configuration with each value's source (file, environment or default); secrets show only as `set` or `unset` and URLs as their origin. Every key is in the [configuration reference](/guides/config-reference/). Coming from the environment variables of an earlier release? See [Upgrading](/guides/upgrading/#settings-move-to-storyshelfserverjsonc).

## Docker Compose

Generate the secret once, keep it, and pass it to Compose from the shell or an `.env` file (Compose does not evaluate `$(…)` inside `environment:`):

```sh
export SHELF_SECRET="$(openssl rand -hex 32)"   # ≥ 32 chars; the data volume needs the same value on every run
```

```yaml
services:
  storyshelf:
    image: ghcr.io/guptasiddhant/storyshelf:<version> # pin a version in production
    ports:
      - "3000:3000"
    volumes:
      - storyshelf-data:/data
      - ./storyshelf.server.jsonc:/app/config/storyshelf.server.jsonc:ro
    environment:
      - SHELF_SECRET=${SHELF_SECRET:?set SHELF_SECRET to at least 32 random characters}
      # Auth (see /guides/auth/): local admin or SSO example
      # - SHELF_ADMIN_PASSWORD=a-long-admin-password   # ≥ 12 chars (local admin, via invite flow)
      # - SHELF_OIDC_CLIENT_SECRET=secret              # the issuer and client id are auth.oidc in the file
volumes:
  storyshelf-data:
```

```jsonc
// storyshelf.server.jsonc, beside the Compose file
{
  "$schema": "https://storyshelf.dev/schema/server/0.19.json",
  "capture": { "concurrency": 2 },
  "retention": { "purgeTtlDays": 30, "branchTtlDays": 30 }, // days a branch's baselines are kept after its last build
  // "auth": { "oidc": { "issuer": "https://keycloak.example.com/realms/myteam", "clientId": "storyshelf" } },
}
```

## Published Storybook subdomains

Opt in to per-project subdomains with `"storybookHosting": { "mode": "subdomain", "baseDomain": "stories.example.com" }` in the config file, and add a wildcard DNS record + TLS cert. The legacy `publishedBaseDomain` option of `createShelfApp` still exists, but setting it together with `storybookHosting` stops boot, so use `storybookHosting` only (ADR 0051):

```txt
*.stories.example.com  →  your.server
```

Then `https://<lowercase-build-id>.stories.example.com` serves one build (one DNS label under the base domain, so the single wildcard record and certificate cover it), and `https://<slug>.stories.example.com` redirects to the project on the portal (ADR 0051). Links shared before the switch keep working; see [Existing links keep working](/concepts/publishing/#existing-links-keep-working).

## Published Storybook compression

Published Storybook files are compressed by default. To turn it off on the StoryShelf server, set:

```ts
createShelfApp({
  database,
  storage,
  config: { publishedCompression: false },
});
```

Compression is on by default. Set `publishedCompression: false` to disable generation and serving of variants. Authorized public, signed-in and signed URL requests keep their existing access rules; signed URLs still answer `private, no-store`. When a build finishes publishing, the server makes a brotli and a gzip copy of each of its text-like files of 1 KB or more (JavaScript, CSS, HTML, JSON, SVG, ...) in the background, so the first request is already compressed. A client that accepts `br` gets brotli, otherwise gzip if it accepts that; each encoding has its own `ETag` and every answer sends `Vary: Accept-Encoding`. The copies are stored once per content hash, next to the content (`derived/published-br/` and `derived/published-gzip/`), and are deleted with it. A file published before this, or one the background pass skipped, gets its copy on its first request, which is answered uncompressed. Missing, invalid or unavailable copies always fall back to the original. Legacy files without a content hash remain uncompressed.

Only compressible files up to 8 MiB are eligible. At most two generation jobs and four variant checks run per storage adapter in each process; work above those limits is skipped and can be attempted on a later request. A variant check that takes longer than 250 ms falls back to the original. Variant storage is additional to the original, shared by content hash, and useful for warm transfer size and latency at the cost of CPU, memory and persistent storage. Savings depend on the files and the workload; the first response is uncompressed.

Variants are disposable derived data under `derived/published-gzip/`; originals and manifests stay authoritative. Build retention removes variants when their original content is collected, and subsequent build purges scan up to 128 variants per pass for orphans. The adapter's list operation enumerates the variant namespace before the bounded checks. Variants may be omitted from backups and will regenerate after restore; missing variants do not affect published files.

Playwright's separate `staticCompression: true` option covers only its temporary loopback server and uses an in-memory per-run cache with smaller limits; see [Remote browsers](/guides/remote-browsers/). A reverse proxy can provide compression instead; leave the application options off if the proxy handles it, and preserve authorization and the signed URL cache policy.

## Auth

- **Local accounts** — invite-only email/password via the auth engine (`SHELF_ADMIN_PASSWORD` bootstraps the admin; `auth.admin.email` is its email).
- **Social / enterprise SSO** — GitHub, Google, Entra, Keycloak, Okta, Auth0, SAML (see [Auth](/guides/auth/)).
- **None** — for VPN-protected deployments.

## Behind a reverse proxy and rate limits

The server counts requests per client address. Behind a load balancer or reverse proxy, every request arrives from the proxy's address unless you tell the server which proxy to trust, so all clients share one count and one busy reviewer or CI run can lock out the rest with `429`. Set `trustProxy` in the config file (or the `trustProxy` option in code) to what sits in front of the server:

- a number: trust that many proxy hops, counted from the server (`1` for one load balancer);
- a list of IPs or CIDRs: trust forwarded headers only from those peers;
- `fly`: read `Fly-Client-IP` on Fly.io;
- unset or `false`: use the socket's address and ignore forwarded headers (the default).

A forwarded header from a peer that is not trusted is never read, so set this only for proxies you run. The per-minute limits, per client address:

| Route                                                              | Limit                          | Counted in            |
| ------------------------------------------------------------------ | ------------------------------ | --------------------- |
| `/api/v1/*`                                                        | 100                            | the shared API bucket |
| `/api/v1/tokens/*`                                                 | 10                             | the shared API bucket |
| `/api/v1/webhooks/*`                                               | 20                             | the shared API bucket |
| Snapshot images (`…/snapshots/:id/image`) read by a signed-in user | 3000                           | their own bucket      |
| Signed Storybook URLs (`/_s/`, `/_r/`)                             | 6000 (`storybookUrlRateLimit`) | their own bucket      |
| `/auth/*`, `/api/auth/*`                                           | 100, 300                       | their own buckets     |
| `GET /api/v1/health`                                               | none                           | not counted           |

An anonymous or token caller reading a snapshot image stays in the shared bucket. A limited request answers `429` with `Retry-After`; the CLI waits that long and retries a few times before it fails.

## Deployment targets — bring your own assembly

StoryShelf is **cross-runtime**: the core router (`createShelfApp`) uses only Web-standard APIs (`Request`, `Response`, `fetch`, `ReadableStream`, `crypto`, `URL`). There is no Node coupling in the core. This means you can assemble and deploy on any platform that runs JavaScript.

### Recommended assembly (self-hosted default)

Use `npm create storyshelf` to scaffold a server with your chosen adapters:

```sh
npm create storyshelf
# ? Which database? SQLite
# ? Which storage? Local filesystem
# ? Which auth? None
# ? Which git provider? None
```

This generates `src/index.ts`, `package.json` and `tsconfig.json` with the correct imports and dependencies.

| Layer         | Package                          | Notes                                        |
| ------------- | -------------------------------- | -------------------------------------------- |
| Database      | `@storyshelf/db/sqlite`          | node:sqlite + Drizzle, WAL mode, single file |
| Storage       | `@storyshelf/core/storage/local` | Local filesystem, `--data-dir`               |
| Capture queue | Database queue (built-in)        | `capture_jobs` in your database, leased      |
| Auth          | `@storyshelf/auth`               | Local accounts, social, SSO/SAML, passkeys   |

Swap the database layer for `@storyshelf/db/postgres` (Postgres via `postgres.js` + Drizzle, see [Postgres provider recipes](/packages/db/#provider-recipes)) or `@storyshelf/db/sqlite/turso` (Turso/libSQL) without changing the rest of the stack.

One `npm start` (or `fly deploy`, `railway up`, `render.com`, etc.) and you're running, as long as the host keeps the instance running: see [Keep one instance running](#keep-one-instance-running).

## Keep one instance running

Captures, publishing and notifications run in the background, after the upload's request has ended. A host that stops the instance when HTTP traffic stops (scale to zero, auto-stop, sleeping free tiers) kills that work mid-run. The jobs stay leased in `capture_jobs`; a lease recovers a killed job by letting another run take it once the lease expires (five minutes by default), but nothing can run it while the instance is asleep. The next request wakes the instance, the job is retried, and the host can stop the instance again before it finishes. Each lost lease counts as an attempt: after the last one the job fails instead of retrying (three attempts for a capture or publish job by default, set by `testing.retries`; five for a notification). Uploads queue up behind the stuck jobs. After you fix the host setting, look for failed builds and retry them from the build page or with `storyshelf retry`.

Set the host to keep at least one instance running, and, where the platform bills CPU only during requests, to keep CPU allocated between them:

| Host                              | Setting                                                                                                                                                                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fly.io                            | `min_machines_running = 1` and `auto_stop_machines = 'off'` under `[http_service]` in `fly.toml` (Fly's default is `'stop'` with `0`, which stops the machine when traffic stops)                                                                                           |
| Google Cloud Run                  | `min_instance_count = 1` and CPU always allocated (`cpu_idle = false` in Terraform, `--no-cpu-throttling` with `gcloud`)                                                                                                                                                    |
| Azure Container Apps              | `min_replicas = 1`                                                                                                                                                                                                                                                          |
| Render                            | A paid instance type that does not spin down: free web services spin down after a period without traffic, and their local filesystem is not kept, so SQLite and uploaded files on it are lost. Use a database and storage that live elsewhere (see the [recipes](./cloud/)) |
| Railway                           | Turn off **Settings → Deploy → Serverless** and redeploy; Railway applies the setting when it creates a container                                                                                                                                                           |
| Docker Compose, a VM, `npm start` | Nothing to change, provided the process is not stopped                                                                                                                                                                                                                      |

The GCP and Azure modules ([GCP](/guides/deployment/gcp/), [Azure](/guides/deployment/azure/)) already do this, and the AWS module keeps its service at one task or more. Hosts that cannot do it are not suitable for capture: see [Capture refuses to start on a serverless host](/guides/troubleshooting/#capture).

### Shutdown

A deploy or a scale-down sends SIGTERM. The server stops accepting requests, lets the ones in flight finish, stops taking jobs and drains running captures, then hands the rest back to the queue, so a restart does not cost an attempt. `shutdownGraceSeconds` (a config file key) bounds the whole shutdown, and the process exits when it ends; unset, the bound is 30 seconds (3 on Fly). Keep the value below the platform's stop window, because a process killed anyway loses its lease and counts an attempt. A server you write yourself gets the same shutdown from [`startServer`](/packages/app/#node-host) (`shutdownTimeoutMs`):

| Platform             | SIGTERM window                                                            | `shutdownGraceSeconds`                                       |
| -------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------ |
| AWS ECS Fargate      | `stopTimeout`, up to 120 seconds                                          | The module sets 30, and `stopTimeout` to the grace plus 10   |
| Google Cloud Run     | 10 seconds, not configurable                                              | 1 to 8, default 8 (the process exits when the shutdown ends) |
| Azure Container Apps | The termination grace, which the module sets to the grace plus 10 seconds | 30                                                           |

**The symptom** is builds that stay `pending` or `capturing`, and jobs on the **Compute jobs** page that look running, until someone opens the app, when they move for a while and then stall again. See [Troubleshooting](/guides/troubleshooting/#capture).

### Object storage on Tigris (Fly.io)

Tigris is an S3-compatible object store that Fly provisions with `fly storage create`, so it needs no new package or preset: it is `@storyshelf/storage/s3` pointed at its endpoint. Keep the database on the machine's volume (SQLite) and move the objects (published Storybooks, screenshots, baselines, diffs) off it, so the volume stops filling up and storage no longer depends on one machine.

```ts
import { createS3Storage } from "@storyshelf/storage/s3";

const storage = createS3Storage({
  bucket: process.env.S3_BUCKET!,
  endpoint: process.env.AWS_ENDPOINT_URL_S3, // https://t3.storage.dev
  region: process.env.AWS_REGION ?? "auto",
});
```

The stock image needs no code: Fly sets `BUCKET_NAME` and `AWS_ENDPOINT_URL_S3` for a Tigris bucket and the image uses it as S3, or set `"storage": { "kind": "s3", "bucket": "…" }` in the config file. Credentials come from the SDK's default chain, so `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` stay Fly secrets and are never passed in code. See `apps/fly-app` in the repository for the demo's wiring, including how it falls back to the volume when no bucket is set and a one-time copy of existing objects.

## CDN in front of published builds

Published Storybook files can sit behind a CDN. What a CDN may keep is decided by the `Cache-Control` each answer carries, which the server sets per request. A CDN must obey it: do not add a default TTL, do not override `private`, and do not cache by URL when the response is `private`.

| Route                                                                       | Who gets it                                                 | `Cache-Control`                                                                                                  | A shared cache (CDN) may store it |
| --------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `/_/<buildId>/*` (a ULID short link)                                        | a public build, or any build on an instance without sign-in | `public, max-age=31536000, immutable`                                                                            | yes, indefinitely                 |
| `/projects/:slug/storybook/build/<buildId>/*`                               | the same                                                    | `public, max-age=31536000, immutable`                                                                            | yes, indefinitely                 |
| `/_/<slug>/` (the project's latest build)                                   | the same                                                    | `public, max-age=60`                                                                                             | yes, for a minute                 |
| `/_/<slug>/*` (a slug, not the root)                                        | the same                                                    | `public, max-age=3600`                                                                                           | yes, for an hour                  |
| `/projects/:slug/storybook/build/<buildId>/` (the landing page, not a file) | the same                                                    | `public, no-cache`                                                                                               | revalidate only                   |
| a private build, signed-in viewer with a role                               | `session`                                                   | `private, no-cache`                                                                                              | no                                |
| `/_s/:token/*` (a signed URL)                                               | the token holder                                            | `private, no-store`; a capture grant may get `private, max-age=N` when `captureAssets.cacheMaxAgeSeconds` is set | no                                |
| `/_r/:token/*` (a read grant)                                               | the token holder                                            | `private, no-store`                                                                                              | no                                |

Rules for the CDN:

- **Public builds** are safe to cache for good: the build's URL names its content, so an entry never goes stale.
- **Private projects** must bypass the cache. Their answers are `private`, and a CDN that stores them would serve one viewer's private build to anyone who asks for the same URL.
- **`/_s/` and `/_r/` must bypass the cache.** They are signed, carry the token in the URL, and are `no-store` (a successful capture-grant answer may use `private`, never `public`).
- **Compression.** Unless `publishedCompression` is `false`, the answer varies by `Accept-Encoding`; the server sends `Vary: Accept-Encoding`, and the CDN must key its cache on it.
- **Never** add `public` or `s-maxage` to an answer the origin marked `private`. Authorization is decided at the origin, so a CDN that keeps a private answer serves it without the check.

A 404 for a private build is the same for every caller and carries no `Cache-Control`; configure the CDN not to cache 404s on these paths, so that a build published later appears at once.

## Running several instances

Several instances can share one database and one storage adapter. Some state is shared between them and some is per process; this decides what a configured limit means.

**Shared** (one copy, seen by every instance):

- the database, including the capture and publish job queue (`capture_jobs`): any instance may take a job, and a lease recovers work from an instance that stops;
- published files and manifests in the storage adapter;
- the AI token budget: usage is counted from the database, so the daily limit holds across instances;
- sessions and signed URLs, provided every instance has the same `SHELF_SECRET`. Set it once and share it.

**Per process** (each instance has its own copy):

- the manifest cache (a bounded cache per storage adapter) and the catalog cache (`catalog.json` by build id): a cold instance reads storage once; the entries are immutable, so this never causes a stale answer;
- the rate-limit buckets: a client's count lives in the instance it reaches;
- the remote-browser connection limiter (`maxConnections`), and the page limit of each capture run (it is set per run and the adaptive controller is per run, so every instance renders its own runs' pages);
- the capture consumer: each instance runs its own, so `capture.concurrency` applies per instance.

What this means for configured limits with N instances:

| Limit                                           | Total across N instances                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `/api/v1/*`, sign-in and signed-URL rate limits | up to N × the configured count for one client, when a load balancer spreads that client over instances |
| `capture.concurrency`                           | N × the value captures run at once; each capture drives a browser                                      |
| remote-browser `maxConnections`                 | N × the value connections to a remote service; divide a provider's session limit by N                  |
| pages rendered at once by capture runs          | N × the page count of one run: each instance runs its own jobs                                         |
| AI token budget                                 | not multiplied: it is counted from the database                                                        |

Choose each per-instance value as the total limit divided by N. For rate limits, a load balancer that keeps one client on one instance (sticky sessions) keeps the count exact for that client.

## Remote browsers

Rendering scales on the browser side, not by adding processes: every instance runs the same `testing` configuration, so every instance offers the same targets. To take browsers off the app host, list remote services in the runner's `browsers` (a self-hosted Playwright server, Azure Playwright Workspaces, a CDP service) and the host needs no installed browsers. `sessions` per service is the page cap per instance; divide a provider's parallel-session limit among instances. See [Remote browsers](/guides/remote-browsers/).

## Capture network

The capture worker renders uploaded Storybooks in a browser on its host. Its traffic outside the build goes through the outbound check (public addresses only, unless a host is in `outbound.allowHosts`; see [Security](/guides/security/#the-capture-browsers-network)), but run the worker with network isolation as well: a container or VM whose egress reaches only the internet, with no route to internal services or the database. A remote browser, or forked capture on its own host, moves rendering off the app host. A forked capture worker receives the same `outbound` policy as the server before its first job.

WebRTC in Chromium and Firefox uses UDP only through the proxy, which offers none, so peer connections fall back to TCP or do not connect. UDP (WebRTC) is not routed for WebKit; isolate the capture worker's network.

## Sizing memory for capture

Capture drives Chromium, which dominates memory use. Each open page costs roughly 100–300 MB, so StoryShelf renders a bounded number of pages at once rather than every story together.

| Setting                                                                        | Default                                                       | What it controls                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------- |
| `testing.concurrency`                                                          | auto: 2 builds on hosts with ≥ 2 CPUs and ≥ 3 GB, otherwise 1 | Builds captured at the same time (each launches its own browser) |
| `createCaptureRunner({ concurrency })` / `capture.concurrency`                 | auto (see below)                                              | Pages rendering at once within one build                         |
| `createCaptureRunner({ navigationTimeoutMs })` / `capture.navigationTimeoutMs` | auto: 30 s, 60 s under 2 CPUs, 90 s under 1 CPU               | Per-page navigation and action timeout                           |

| `createCaptureRunner({ reusePages })` / `capture.reusePages` | on | Reuse a pool of reset pages instead of opening one per capture; `false` or `0` opens a fresh page each time |
| `createCaptureRunner({ recycleBrowserEvery })` / `capture.recycleBrowserEvery` | `150` (`0` disables) | Captures between browser restarts |

The defaults are sized from the CPU and memory the process can actually use, including container limits (cgroup CPU quota and memory limit), so a 0.5 vCPU / 1 GB container on a big host is treated as 0.5 / 1 GB. Pages at once is the smaller of the CPU count (rounded up), `(memory − 512 MB) / 300 MB`, and 4, with a minimum of 1. In practice:

| Host           | Builds at once | Pages at once | Navigation timeout |
| -------------- | -------------- | ------------- | ------------------ |
| 0.5 vCPU, 1 GB | 1              | 1             | 90 s               |
| 1 vCPU, 2 GB   | 1              | 1             | 60 s               |
| 2 vCPU, 4 GB   | 1              | 2             | 30 s               |
| 4 vCPU, 8 GB   | 2              | 4             | 30 s               |

More pages than CPUs does not make capture faster: the pages compete for the same cores, each loads more slowly, and slow loads time out. The orchestrator also gives each render a time budget of 15 minutes, or 15 seconds per capture for large builds, whichever is longer (an explicit `renderTimeoutMs` always wins). One page at a time on a small host is slower, so a 1,000-capture build gets about 4 hours before it is cancelled as hung; without this, a build that is merely slow would be reported as timed out.

Screenshots are written to storage as each one is captured instead of being held until the whole build has rendered, so memory use no longer grows with the number of stories.

Captures reuse a small pool of pages by default. Each page runs in its own browser context and is reset between captures (cookies, local and session storage and IndexedDB cleared, blank document), a page is resized when the viewport changes, and a page that failed a capture is thrown away rather than reused. Set `reusePages: false` (or `capture.reusePages: false` in the config file) to open a fresh page per capture, for example if a story leaks state outside those resets and affects the next one. Reuse mostly saves page startup time, which matters most on slower hosts.

Chromium grows slowly over a long run, so a local browser is closed and relaunched every 150 captures. A connected remote target is instead disconnected and reconnected, never sent `Browser.close`, so sibling clients and the provider machine survive. The restart happens between batches, after in-flight pages finish, so no capture is interrupted. At the start of every render the runner logs a `capture sizing` line with the detected `cpus` and `memoryMb` and the resulting `pages`, `navigationTimeoutMs` and `recycleBrowserEvery`; check it first if a host behaves differently from the table.

If your platform reserves CPU in a way the container cannot see (for example a VM with a fractional share), the detection cannot know; set the values explicitly.

Node itself is cheap by comparison, but its default heap limit can be larger than what is left once Chromium has its share. On small hosts cap it, for example `NODE_OPTIONS=--max-old-space-size=384` on a 1 GB machine (the Fly demo sets this in `fly.toml`), so Node collects garbage earlier instead of crowding out the browser.

Storing the uploaded Storybook for the published preview handles at most 8 files at a time, so large builds (thousands of files) no longer have to fit in memory. Chromium is launched with low-memory flags (`--disable-dev-shm-usage`, `--disable-extensions`, `--disable-background-networking`, `--mute-audio`); rendering-affecting flags such as `--disable-gpu` are intentionally not used, because they can change pixels and cause false visual diffs.

If builds still run out of memory, lower the runner concurrency first, then add RAM.

## Supported targets

These targets are documented and tested in CI or nightly ([ADR 0050](https://github.com/GuptaSiddhant/StoryShelf/blob/main/docs/adr/0050-cloud-deployment.md), decision 5).

| Target                      | What runs                                        | Status                                                                     |
| --------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------- |
| Docker or Compose           | The full product, with capture                   | Supported. See [Docker Compose](/guides/deployment/docker-compose/).       |
| Fly                         | The full product, with capture                   | Supported.                                                                 |
| AWS ECS Fargate             | The full product, with capture                   | Supported. See [AWS](/guides/deployment/aws/).                             |
| GCP Cloud Run               | The full product, with capture                   | Supported. See [GCP](/guides/deployment/gcp/).                             |
| Azure Container Apps        | The full product, with capture                   | Supported. See [Azure](/guides/deployment/azure/).                         |
| Vercel, Netlify, AWS Lambda | The app **without capture** (hosting and review) | Supported. A runner is refused on Lambda and warned on Vercel and Netlify. |
| Kubernetes (a Helm chart)   | The full product, with capture                   | Supported. See [Kubernetes](/guides/deployment/kubernetes/).               |
| Cloudflare Workers          |                                                  | **Not supported yet.** It waits on the blockers reported in #396.          |

The three clouds each have a versioned Terraform module in `deploy/terraform/` that deploys the published image on one container service with a managed Postgres, a storage bucket and a secret store. Each page also lists the exact permissions and the environment to copy if your team won't use the module.

- [AWS: ECS Fargate, S3, RDS Postgres, Cognito](/guides/deployment/aws/)
- [GCP: Cloud Run, GCS, Cloud SQL Postgres](/guides/deployment/gcp/)
- [Azure: Container Apps, Blob, PostgreSQL Flexible Server](/guides/deployment/azure/)
- [Kubernetes: the Helm chart](/guides/deployment/kubernetes/)
- [Cloud assembly](/guides/deployment/cloud/): swap each layer on its own, with Postgres provider recipes

The modules use Postgres only. Capture runs in the app's container, and remote browsers are optional. For single-host Docker Compose or a bare `npm start` on Fly, Railway, Render or a VPS, the [Docker Compose](/guides/deployment/docker-compose/) page covers the compose file, subdomains and auth.
