# Deployment

> Part of the [StoryShelf architecture spec](./README.md).

## Deployment

### Docker

The server is one container. Capture runs **in-process** with the image's own Chromium: no Docker socket mount, no repository cloning. Its only state is the data directory (`dataDir` in `storyshelf.server.jsonc`, `/data` in the image).

The image is built from `apps/fly-app/Dockerfile`, a rolldown bundle of `apps/fly-app/instance.ts` (the module `storyshelf-server serve` loads) and the `storyshelf-server` bin, started with `storyshelf-server serve` (on `PATH` in the image). The build context must be the repository root. The official image (#887) and the cloud modules (ADR 0050) are coming; until then, build from this Dockerfile.

The release workflow's image job builds `apps/server-image/Dockerfile` instead, and pushes one build to `ghcr.io/guptasiddhant/storyshelf` and to `docker.io/guptasiddhant/storyshelf` (#1027) under the same tags (`<version>`, `latest`, and the `-hosting` variants). Both registries therefore share one digest, and the provenance and SBOM attestations travel with the pushed manifest, so both carry them. Docker Hub is skipped with a notice while `DOCKERHUB_TOKEN` is unset, and the release still publishes to GHCR. `DOCKERHUB_USERNAME` is optional and defaults to `guptasiddhant`.

The image ships the bundle plus a production-only install of `apps/server-image`'s `dependencies` (#1556): `pino`, `pg`, `playwright-core`, `axe-core` and `sharp`, with their own dependencies (about 43 MB, built per platform so each architecture gets its own `@img/sharp-*` binaries). Everything else the bundle inlines is a `devDependency`. `runtime-deps.test.ts` builds the bundle and fails when a bare import is not a declared dependency or a dependency is no longer imported. The `-hosting` variant starts with capture off and loads only `pino` and `pg`, so it also drops `playwright-core`, `axe-core` and `sharp`.

The public website and the Fly demo follow stable releases only (ADR 0043): `release.yml` calls `website.yml` (built from the release tag) and `fly.yml` (the official image of that version when it exists, else a build from the tag) after the tag is created, and a push to `main` deploys neither. Both can be run by hand with `workflow_dispatch`; website PRs are still built and link-checked in `ci.yml`. To check an unreleased fix on the real demo machine, `fly-preview.yml` (by hand only) builds a given branch, tag or commit from its `apps/fly-app/Dockerfile` and deploys it without seeding; the next stable release, or `fly.yml` run with a version, puts a release back.

A release pull request (`release/v*`) runs `release-dry-run.yml` before the owner merges it (#1097), so the blockers of a release show up while it is still a pull request. It publishes and deploys nothing. Three jobs: `images` (check name `release images build`) builds both variants of `apps/server-image/Dockerfile` for `linux/amd64,linux/arm64` (the arm64 build is the one CI never runs); `npm` runs `scripts/check-npm-packages.mjs`, which fails when a public package is not on npm yet (a first publish cannot use trusted publishing, so the message says to publish it once by hand and then run `scripts/npm-trust-all.mjs`) and, when the `NPM_TOKEN` secret is set, also checks each package's trusted publisher; `demo` fills a `/data` volume with the previous release's demo image, boots the image `fly.yml` will deploy (the official image when `FLY_OFFICIAL_IMAGE` is `true`, else `apps/fly-app/Dockerfile`) on that volume, and requires `/api/v1/health` to answer, which catches volume ownership and migration problems before Fly does. On any other pull request the jobs are skipped, so they can be required checks; `workflow_dispatch` runs them on any branch. `changeset` and `docs:check` are separate checks and are unchanged.

The stable release pull request is kept current by `release-pr.yml` (ADR 0043, #1098). While one `release/v*` pull request is open and `main` has gained changesets its branch does not consume, the workflow prepares the release again on `main`. Release branches are append-only: nothing force-pushes them. An unchanged version adds one merge commit to the branch (parents: the open pull request's head, which is what the workflow last pushed, and `main`; tree: the freshly prepared release) and pushes it as a plain fast-forward, so the pull request keeps its number and auto-merge. If the branch moved since, the push is rejected and the job fails with a message. A changed bump (patch to minor) pushes a new `release/v<version>`, opens its pull request and closes the old one. The workflow never force-pushes any branch. `scripts/release-due.mjs` makes the open, refresh or nothing decision.

```sh
docker build -f apps/fly-app/Dockerfile -t storyshelf .
docker run -p 3000:3000 \
  -v storyshelf-data:/data \
  -e SHELF_SECRET=your-hmac-secret-of-at-least-32-chars \
  storyshelf
```

```yaml
# docker-compose.yml
services:
  storyshelf:
    build:
      context: .
      dockerfile: apps/fly-app/Dockerfile
    ports:
      - "3000:3000"
    volumes:
      - storyshelf-data:/data
      # Every non-secret setting: one reviewable file (ADR 0056). The image reads this path.
      - ./storyshelf.server.jsonc:/app/config/storyshelf.server.jsonc:ro
    environment:
      # Signs sessions. Keep it stable across restarts.
      - SHELF_SECRET=your-hmac-secret-of-at-least-32-chars
      # Site-admin API access (project creation, purge). Never the same value as SHELF_SECRET.
      - SHELF_ADMIN_TOKEN=your-admin-token-of-at-least-32-chars

volumes:
  storyshelf-data:
```

```jsonc
// storyshelf.server.jsonc
{
  "retention": { "purgeTtlDays": 30 }, // a daily purge of finished builds older than 30 days; unset means no purge
  "capture": { "concurrency": 2 }, // concurrent captures on this instance
  "trustProxy": 1, // behind a load balancer: the proxies allowed to name the client (see "Behind a proxy")
}
```

The environment holds only secrets, platform values (`PORT`, `DATABASE_URL`, `AWS_*`), the file's location (`SHELF_SERVER_CONFIG`, `SHELF_SERVER_CONFIG_JSON`) and a few break-glass switches (ADR 0056, decision 2); the website's [configuration reference](../../apps/website/src/content/docs/guides/config-reference.md) lists every key and is generated from the registry below. The Fly demo's own instance (`apps/fly-app/instance.ts`) still reads some variables until its cut-over: `SHELF_DATA_DIR`, `PORT`, `SHELF_PUBLIC_BASE_URL`, `SHELF_ADMIN_PASSWORD` (with `SHELF_SECRET`, required when `FLY_APP_NAME` is set, or boot throws; `SHELF_ALLOW_NO_AUTH=1` opts out, #1360) and `SHELF_ADMIN_TOKEN`. The branch cleanup interval and the legacy published-Storybook subdomain domain are `ShelfConfig` fields (`branchGcIntervalMs`, `publishedBaseDomain` in `core/src/config.ts`) that you set in your server's code: the image reads no key for them (`storybookHosting` replaces the domain, ADR 0051). SSO providers are code-driven recipes; only a `{env:NAME}` reference inside the auth config resolves (see `/guides/auth/oidc`).

### Server settings registry

Every server-side setting the image and `storyshelf-server` read has one row in the registry
(`packages/core/src/server-settings/`, re-exported by `@storyshelf/core/config`; ADR 0056): its key path
in `storyshelf.server.jsonc`, zod schema, default, docs text, whether it is a secret, and, for a secret, the
environment name that carries it (the removed names stay in the row so `config migrate` and the refusal can name the key). It lives in core beside `ShelfConfig`'s own schemas, which the file loader will
validate against; `@storyshelf/common` stays free of zod.

- `OPERATOR_SETTINGS` (`config-env.ts`) is the view of the rows with an `operator` binding.
- `reference.ts` renders the website's configuration reference from the rows (`nub packages/core/scripts/server-config-reference.ts`); `reference.test.ts` fails when `guides/config-reference.md` drifts.
- `SERVER_SECRETS` is the closed list of secrets (ADR 0056, decision 2); a secret never appears in the file
  or its schema.
- `SETTING_KINDS` is the fixed `kind` table of the pluggable parts (database, storage, remote browsers,
  image engine, notifiers): the subpath each imports lazily and its optional peers, checked against
  `config/version-manifest.json`.
- `config/storyshelf.server.schema.json` is generated from the rows (`nub packages/core/scripts/server-config-schema.ts`);
  `json-schema.test.ts` fails when it drifts.
- `coverage.test.ts` fails when code reads a `SHELF_*` name that is neither a row nor on `NON_CONFIG_NAMES`
  (the CLI's, the break-glass switches, the config location, internal and test names). It reuses the docs
  check's scan (`scripts/setting-names.mjs`).

### Server config file

`loadServerConfig` (`server-settings/loader.ts`, the registry's only module that reads files) finds
`storyshelf.server.jsonc` (ADR 0056, decision 3): `SHELF_SERVER_CONFIG_JSON` (content), then
`SHELF_SERVER_CONFIG` (path; setting both refuses), then `/app/config/storyshelf.server.jsonc`, then the
file beside the instance's `package.json`. No file is valid. It parses JSONC (`jsonc-parser`, owned by
core), validates against the registry's schemas, and refuses an unknown key, a wrong type, a duplicate
key, a secret or secret-shaped key, a URL carrying a credential, and a key whose variable is set too.
Every refusal (`ServerConfigError`) names key paths and variables, never a value.

- `storyshelf-server` loads it before every command's factory, which receives it as its second
  argument (`defineShelfInstance(async (env, file) => options)`); `doctor` runs the same check.
- `storyshelf-server config print` shows `effectiveSettings`: each value's source (`file`, `env`,
  `default`), secrets as `set`/`unset`, URLs as origin only. It loads no instance module.
- The stock image applies the file itself (`apps/server-image`), refusing a removed `SHELF_*` name; Helm renders it from `config` into a ConfigMap and the Terraform modules pass their `config` object as `SHELF_SERVER_CONFIG_JSON`. A `create-storyshelf` factory reads it too.

### Behind a proxy

Rate limits (`/api/v1/*`, sign-in, the signed Storybook routes) count per client IP. By default that is the socket peer, so behind a load balancer every user shares the proxy's buckets, and one client can use up sign-in for all. `ShelfConfig.trustProxy` names the proxies that may report the client; the image and the Fly demo map it from the config file's `trustProxy` (`parseTrustProxy` in `core/src/config.ts`):

| `trustProxy`                | Client IP                                                                                       | Use on                                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| unset, `false`, `0`         | the socket peer (no forwarded header is read)                                                   | a server clients reach directly                                                                                                     |
| `1`, `2`, …                 | `X-Forwarded-For`, counting that many hops from the right                                       | one load balancer (`1`): ECS behind an ALB, Cloud Run, Azure Container Apps                                                         |
| `10.0.0.0/16,2001:db8::/32` | `X-Forwarded-For`, read only when the peer is in the list; the rightmost entry outside the list | proxies with known addresses                                                                                                        |
| `fly`                       | `Fly-Client-IP`                                                                                 | Fly.io (`apps/fly-app/instance.ts` and `apps/server-image/settings.ts` use it when `FLY_APP_NAME` is set and `trustProxy` is unset) |

One resolver (`createClientIpResolver`, `app/src/middleware/client-ip.ts`) serves every rate-limit bucket. A forwarded header from a peer that is not trusted is never read, and an entry that is not an IP never names a client. Count only the proxies you run: a count higher than the real chain lets a client pick its own bucket by sending `X-Forwarded-For`. Limits stay per process.

### CDN in front of published builds

Published Storybook files can sit behind a CDN. What a CDN may keep is decided by the `Cache-Control` each answer carries, which the server sets per request. A CDN must obey it: do not add a default TTL, do not override `private`, and do not cache by URL when the response is `private`.

| Route                                         | Who gets it                                                 | `Cache-Control`                                                                                                  | A shared cache (CDN) may store it |
| --------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `/_/<buildId>/*` (a ULID short link)          | a public build, or any build on an instance without sign-in | `public, max-age=31536000, immutable`                                                                            | yes, indefinitely                 |
| `/projects/:slug/storybook/build/<buildId>/*` | the same                                                    | `public, max-age=31536000, immutable`                                                                            | yes, indefinitely                 |
| `/_/<slug>/` (the project's latest build)     | the same                                                    | `public, max-age=60`                                                                                             | yes, for a minute                 |
| `/_/<slug>/*` (a slug, not the root)          | the same                                                    | `public, max-age=3600`                                                                                           | yes, for an hour                  |
| a public build's Storybook landing page       | the same                                                    | `public, no-cache`                                                                                               | revalidate only                   |
| a private build, signed-in viewer with a role | `session`                                                   | `private, no-cache`                                                                                              | no                                |
| `/_s/:token/*` (a signed URL)                 | the token holder                                            | `private, no-store`; a capture grant may get `private, max-age=N` when `captureAssets.cacheMaxAgeSeconds` is set | no                                |
| `/_r/:token/*` (a read grant)                 | the token holder                                            | `private, no-store`                                                                                              | no                                |

Rules for the CDN:

- **Public builds** are safe to cache for good: the build's URL names its content, so an entry never goes stale.
- **Private projects** must bypass the cache. Their answers are `private`, and a CDN that stores them would serve one viewer's private build to anyone who asks for the same URL.
- **`/_s/` and `/_r/` must bypass the cache.** They are signed, carry the token in the URL, and are `no-store` (a successful capture-grant answer may use `private`, never `public`).
- **Compression.** Unless `publishedCompression` is `false`, the answer varies by `Accept-Encoding`; the server sends `Vary: Accept-Encoding`, and the CDN must key its cache on it.
- **Never** add `public` or `s-maxage` to an answer the origin marked `private`. Authorization is decided at the origin, so a CDN that keeps a private answer serves it without the check.

A 404 for a private build is the same for every caller and carries no `Cache-Control`; configure the CDN not to cache 404s on these paths, so that a build published later appears at once.

### Running several instances

Several instances can share one database and one storage adapter. Some state is shared between them and some is per process; this decides what a configured limit means.

**Shared** (one copy, seen by every instance):

- the database, including the capture and publish job queue (`capture_jobs`): any instance may take a job, and a lease recovers work from an instance that stops;
- published files and manifests in the storage adapter;
- the AI token budget: usage is counted from the database, so the daily limit holds across instances;
- sessions and signed URLs, provided every instance has the same `SHELF_SECRET`. Set it once and share it.

**Per process** (each instance has its own copy):

- the manifest cache (a bounded cache per storage adapter) and the catalog cache (`catalog.json` by build id): a cold instance reads storage once; the entries are immutable, so this never causes a stale answer;
- the rate-limit buckets: a client's count lives in the instance it reaches;
- the remote-browser connection limiter (`maxConnections`) and the render page limit;
- the capture consumer: each instance runs its own, so `capture.concurrency` applies per instance.

What this means for configured limits with N instances:

| Limit                                           | Total across N instances                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `/api/v1/*`, sign-in and signed-URL rate limits | up to N × the configured count for one client, when a load balancer spreads that client over instances |
| `capture.concurrency`                           | N × the value captures run at once; each capture drives a browser                                      |
| remote-browser `maxConnections`                 | N × the value connections to a remote service; divide a provider's session limit by N                  |
| render pages per instance                       | N × the per-instance page limit                                                                        |
| AI token budget                                 | not multiplied: it is counted from the database                                                        |

Choose each per-instance value as the total limit divided by N. For rate limits, a load balancer that keeps one client on one instance (sticky sessions) keeps the count exact for that client.

### Node host (`@storyshelf/app/node`)

Every Node server (the product image `apps/server-image`, the Fly demo `apps/fly-app`, the dev server
`apps/dev-server`) serves its app through `startServer({ app, port, handleSignals, shutdownTimeoutMs,
beforeListen })` (`packages/app/src/node/`). It takes an app that already exists and owns the rest:
readiness (`app.lifecycle.setup()`, then `beforeListen` for boot hooks such as the admin account and
the demo viewer, then the port), the listener and its connections, and one bounded shutdown however it
starts (a signal, `close()`, an abort, a failed start). The shutdown stops accepting, closes idle
keep-alive sockets, lets requests in flight finish with `Connection: close` for at most half of
`shutdownTimeoutMs` (default 30 s) and then destroys their sockets, and calls
`app.lifecycle.teardown({ graceMs })` with the rest, less a reserve for closing adapters: the #912 job
drain hands still-running jobs back to the queue within it. It resolves by the deadline and reports an
incomplete shutdown (`incomplete: "timeout" | "teardown-failed"`). The module has no side effects at
import, registers only its own SIGINT/SIGTERM handlers and removes them, and never calls
`process.exit`: each executable exits after `await server.closed`. `@hono/node-server` is a runtime
dependency of `@storyshelf/app` only.

### AWS (Terraform module)

The module in `deploy/terraform/aws` runs the published image on ECS Fargate; each task's `db-init` container creates the app database user and grants it `rds_iam` before the app starts. The first-boot database step (db-init: app user, rds_iam grant, backups) is checked by `terraform validate` only and has not yet run against a real RDS; tracked in #1096.

### Development

```sh
nub ci              # install workspace dependencies
nub run serve       # dev server from TypeScript source on :3000, data in .dev-data/
```
