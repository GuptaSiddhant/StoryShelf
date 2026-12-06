# StoryShelf Fly App (apps/fly-app)

Production demo: SQLite on the volume (`@storyshelf/db/sqlite`), objects on **Tigris** through `@storyshelf/storage/s3` (or on the volume with core's local storage when no bucket is configured), `runner` for capture, and **workspace packages** (no publish).

- `instance.ts` (a `defineShelfInstance` module that `storyshelf-server serve` loads) mirrors `apps/dev-server/src/server.ts:1`. Every non-secret setting comes from `storyshelf.server.jsonc` (`file-settings.ts`, ADR 0056, #1088); the environment keeps only the Fly secrets (`SHELF_SECRET`, `SHELF_ADMIN_PASSWORD`, …), `PORT` and `NODE_OPTIONS`.
- `Dockerfile` is multi-stage, cache-efficient, and uses `ghcr.io/nubjs/nub:0.8.1` for `nub install --frozen-lockfile` with BuildKit cache mount, then `mcr.microsoft.com/playwright:v1.62.1-noble` for runtime. Build context must be **repo root**.

## Local run

```sh
nub install
SHELF_SERVER_CONFIG_JSON='{ "dataDir": ".dev-data" }' node --conditions=source --experimental-transform-types packages/app/src/server-bin/bin.ts serve --entry apps/fly-app/instance.ts
```

## Fly deploy (manual)

```sh
fly apps create storyshelf
fly volumes create storyshelf_data --region iad --size 1
fly secrets set SHELF_SECRET=$(openssl rand -hex 32) --app storyshelf
fly secrets set SHELF_ADMIN_PASSWORD=... --app storyshelf   # required on Fly (see below)
fly deploy . --config apps/fly-app/fly.toml --dockerfile apps/fly-app/Dockerfile --remote-only
fly status -a storyshelf
```

**Sign-in is required on Fly (#1360).** With `FLY_APP_NAME` set (Fly does), `instance.ts` throws at boot, naming the missing setting, unless both `SHELF_ADMIN_PASSWORD` and `SHELF_SECRET` are set, so the health check fails and Fly keeps the previous machine instead of serving an open app. `SHELF_ALLOW_NO_AUTH=1` opts out for a deliberately open demo. Without `FLY_APP_NAME` (local runs) no password still means auth off. `fly-dry-run.yml` boots the image with sign-in on and asserts `auth: true` from `/api/v1/health`.

`.github/workflows/fly.yml` deploys a stable release, never a push to `main`: `release.yml` calls it after the tag and the image exist, and `workflow_dispatch` takes a `version`. It runs `ghcr.io/guptasiddhant/storyshelf:<version>` when that image exists (from v0.12.0) and otherwise builds from the release tag. The demo shows one project, `storyshelf-ui` (the app's own Storybook, uploaded by `app-storybook.yml`). The `seed` job runs `seed.sh` after each deploy: it deletes the old seeded `demo-design-system` project through the admin API (a no-op once it is gone) and creates `storyshelf-ui` when missing. The one published read-only account `demo@storyshelf.js.org` (`auth.readOnlyAccounts`, #1274) is made a viewer of `storyshelf-ui` only. Until the cut-over the server creates it at boot from the `SHELF_DEMO_VIEWER_PASSWORD` Fly secret (`demo-viewer.ts`); from #1548 `seed.sh` also creates it through the admin API (an invite, accepted with the password, then a `viewer` membership), so the official image needs no demo code. The `seed` job passes the password as the `SHELF_DEMO_VIEWER_PASSWORD` **GitHub repository secret**, a secret of that step only (never echoed, never in a URL or an argument); without it the script skips the account. Each deploy re-invites the account, which sets its password to the secret's current value. It needs the `STORYSHELF_ADMIN_TOKEN` repo secret to match the `SHELF_ADMIN_TOKEN` Fly secret.

## Settings file (#1601, #1088)

`fly.toml` delivers `storyshelf.server.jsonc` to `/app/config/storyshelf.server.jsonc` with `[[files]]` (ADR 0056), and the demo's own `instance.ts` reads every non-secret setting from it, as the official image does: `publicBaseUrl`, `dataDir`, `storage` (Tigris bucket), `retention`, `serverTiming`, `ai.model`, `auth.admin.email`, `auth.readOnlyAccounts` and the sign-in text. `fly.toml` `[env]` keeps only `NODE_OPTIONS` and `PORT`: a variable that sets a setting the file also sets refuses boot ("each setting has one home"), and a retired `SHELF_*` name refuses boot whatever the file says (`refuseRemovedSettings`). That conflict is what stopped the v0.21.0 deploy. A `REPLACE-ME` value in the file refuses boot too, naming the key, so a release can never open the wrong bucket or create an admin under a made-up email.

`boot-as-fly.sh` boots an image the way Fly runs it: fly.toml's `[env]`, the `[[files]]` mount, the volume, `FLY_APP_NAME`, and every Fly secret name the owner has set (throwaway values; Tigris is an S3 emulator). `fly-dry-run.yml` runs it on every PR that reaches the `fly` job, once with the retired secrets still set (it must refuse, naming them) and once as the cut-over runbook leaves them (it must answer `/api/v1/health` with sign-in on and S3 storage).

Secrets stay Fly secrets, never in the file. The volume, the database path (`/data/shelf.db`) and the bucket keys are unchanged, so the switch keeps all data; the database migrates from its current schema at the first boot.

## Cut-over to the official image (owner's step)

`apps/fly-app` shrinks to configuration: the demo runs `ghcr.io/guptasiddhant/storyshelf` unchanged (#1088). **Nothing below has been run**, and merging #1548 does not start it: the cut-over is `FLY_OFFICIAL_IMAGE=true` plus a `fly.yml` dispatch, which only the owner does.

**What the image reads instead of `apps/fly-app` code**

| Demo feature                                         | In the official image                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server-Timing headers (`serverTiming: true` in code) | `"serverTiming": true` in `storyshelf.server.jsonc`.                                                                                                                                                                                                                                                                               |
| AI insights (`ai.ts`)                                | `ANTHROPIC_API_KEY` (Fly secret, unchanged; only checked for presence). `SHELF_AI_MODEL`, `SHELF_AI_DAILY_TOKENS` and `SHELF_AI_CALLS_PER_PROJECT_PER_HOUR` default to the demo's `claude-haiku-5-5`, 100000 and 5, so set none of them. The demo had them fixed in code; the image reads them, so a stray value now takes effect. |
| Read-only demo account (`demo-viewer.ts`)            | `seed.sh` through the admin API (see "Fly deploy" above). `auth.readOnlyAccounts` stays in `storyshelf.server.jsonc`.                                                                                                                                                                                                              |
| Browser on a Sprite (`sprite.ts`)                    | a `remoteBrowsers` entry in `storyshelf.server.jsonc` plus the `SHELF_REMOTE_BROWSER_ENDPOINT` and `_TOKEN` Fly secrets, after the Sprite's proxy is redeployed (cut-over step 1).                                                                                                                                                 |

**Settings to set before the cut-over**

1. GitHub repository secret `SHELF_DEMO_VIEWER_PASSWORD`: the demo account's password (the same value as the Fly secret of that name; Fly cannot print it, so use the one you keep). Without it the seed job skips the account and the public login stops working after the cut-over.
2. Fly secrets `SHELF_ADMIN_PASSWORD`, `SHELF_SECRET` (32+ characters) and `SHELF_ADMIN_TOKEN` stay; `STORYSHELF_ADMIN_TOKEN` (repo secret) must match the last. `ANTHROPIC_API_KEY` stays. `BUCKET_NAME` and the Tigris `AWS_*` come from `fly storage create`.
3. `fly.toml` delivers `storyshelf.server.jsonc` (`[[files]]`, #1601), which carries every setting; its `[env]` holds only `NODE_OPTIONS` and `PORT` since #1088. Leave `remoteBrowsers` out of the file and `SHELF_REMOTE_BROWSER_*` unset until the Sprite's proxy is redeployed (cut-over step 1): the image then offers its own `chromium` only. **Check `storyshelf-ui` first** (Project settings → Capture): `seed.sh` does not change an existing project, and if it still selects `chromium@sprite` the image has no such target, so its builds are refused rather than falling back to Chromium. Select `chromium` before the cut-over (the Sprite target comes back once step 1 is done).
4. Afterwards `fly secrets unset SHELF_DEMO_VIEWER_PASSWORD -a storyshelf` is optional: the official image does not read it.

**Sprite as `chromium@sprite` through the generic settings (needs the proxy redeployed first)**

| The demo today                                                                                              | Generic setting                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SPRITE_BROWSER_URL` (or a lookup with `FLY_SPRITES_TOKEN`)                                                 | `SHELF_REMOTE_BROWSER_ENDPOINT` = the Sprite's URL as `wss://…/`. No lookup is needed.                                                                                                                                                                 |
| `remote({ name: "sprite", engines: ["chromium"], protocol: "playwright", reach: "loopback", sessions: 1 })` | `remoteBrowsers: [{ kind: "remote", name: "sprite", engines: ["chromium"], protocol: "playwright", reach: "loopback", sessions: 1 }]` in `storyshelf.server.jsonc`: the target stays `chromium@sprite`.                                                |
| `SPRITE_BROWSER_SECRET`, sent as the header `x-storyshelf-secret`                                           | `SHELF_REMOTE_BROWSER_TOKEN` = the same secret; it is sent as `Authorization: Bearer <token>`, which `sprite/proxy.mjs` now accepts (the old header still works, so the demo is unaffected). Only the Sprite itself must be updated (cut-over step 1). |
| A `/healthz` poll for up to 60 s after a wake                                                               | The generic connection retries connection-level failures with backoff. It is not measured against a cold Sprite.                                                                                                                                       |

No new product setting is needed: the fix is in `sprite/proxy.mjs`, which takes effect only when the owner re-runs `sprite/setup.sh` (it restarts the proxy, which reads its code and secret at start-up).

**Cut over**

0. **Before:** `FLY_OFFICIAL_IMAGE` is unset; note the current release (the rollback target).
1. **Re-run the Sprite setup** (optional, but needed for `chromium@sprite`): `export SPRITE_BROWSER_SECRET=<the current secret>` and `bash apps/fly-app/sprite/setup.sh`. It restarts the proxy with the Bearer support and re-checks that strangers get 401; confirm that line in its output, and that a request with a wrong `Authorization: Bearer` also gets 401. Then set the Fly secrets `SHELF_REMOTE_BROWSER_ENDPOINT` (`wss://<sprite url>/`) and `SHELF_REMOTE_BROWSER_TOKEN` (= the secret), and add the `remoteBrowsers` entry to `storyshelf.server.jsonc` per the table above, and keep `storyshelf-ui` on `chromium@sprite`. **If the cut-over happens before `setup.sh` is re-run, leave the `remoteBrowsers` entry and `SHELF_REMOTE_BROWSER_*` unset** (the image then offers its own `chromium` only) and select `chromium` in the project first, as in the settings list above.
2. **Volume ownership.** From a one-off machine with `storyshelf_data` mounted at `/data`: `ls -ldn /data /data/shelf.db` (uid 0 today). Take a snapshot first (`fly volumes snapshots create <id>`), then `chown -R 1000:1000 /data` and expect `1000 1000` from `ls -ldn`.
3. `fly.toml` `[env]` already holds no setting (#1088). Set `FLY_OFFICIAL_IMAGE=true`, dispatch `fly.yml` with the release version and watch `fly logs -a storyshelf`. The `seed` job then creates the account.
4. **Expected:** the boot log shows `adapters` with `storage: "s3"`, `ai insights` with `aiModel: "anthropic.messages:claude-haiku-5-5"`, the server config file read from `/app/config/storyshelf.server.jsonc`, and no value. `GET https://storyshelf.fly.dev/api/v1/health` answers 200 with the release version and `"ai": true`; a response carries a `Server-Timing` header; signing in as `demo@storyshelf.js.org` works, reads `storyshelf-ui` only and cannot write.
5. **Rollback:** unset `FLY_OFFICIAL_IMAGE` and dispatch `fly.yml` again (it builds `apps/fly-app/Dockerfile`; root can still read a volume that uid 1000 owns). If it stays down, `fly deploy --image` the release noted in step 0, or restore the snapshot.

**Still needed after the cut-over** (delete the rest of `apps/fly-app` then, not before): `migrate.ts` and `migrate-to-s3.*` only until the volume-to-bucket copy is confirmed done (the official image does not ship them). `legacy-env.ts` (the image's boot guard refuses renamed names), `storage.ts` (`readS3Bucket` in the image) and `require-auth.ts` (sign-in is on by default in the image) are covered by the image.

## Notes

- Capture concurrency is sized automatically from the VM's CPU and memory (1 build, 1 page at a time on the 1 GB shared-CPU VM). Set `capture.concurrency` in `storyshelf.server.jsonc` to override the page count; raise it only after scaling `[[vm]]` CPUs and memory.
- `NODE_OPTIONS=--max-old-space-size=384` in `fly.toml` caps the Node heap so Chromium keeps the rest of the 1 GB. Raise it together with `[[vm]] memory`.
- `"retention": { "purgeTtlDays": 7 }` in `storyshelf.server.jsonc` turns on the daily build purge: builds older than 7 days are removed (a build a baseline still needs is kept, and so is each branch's newest), so the volume and bucket stop growing. It is opt-in per deployment; remove it (or change the number) in the file and redeploy. It needs retention to be active on the SQLite database: if the System page says "Retention is paused", fix the baseline it names and restart. `apps/dev-server` reads `SHELF_PURGE_TTL_DAYS` itself.
- Persistent volume `/data` holds `shelf.db`, and, without a bucket, every stored object too (survives redeploys). With the bucket configured it holds only `shelf.db*` and scratch space.
- `NODE_OPTIONS=--conditions=source` resolves `@storyshelf/*` to `src/` via `exports.source` in `packages/*/package.json:83`.
- `*.fly.dev` wildcard works for `PUBLISHED_BASE_DOMAIN=storyshelf.fly.dev` if set.

## Object storage on Tigris

The 1 GB volume used to hold SQLite **and** every published Storybook, screenshot, baseline and diff. Objects now go to a Tigris bucket (S3-compatible, `@storyshelf/storage/s3`); SQLite stays on the volume.

**Configuration.** The bucket is `storage.bucket` in `storyshelf.server.jsonc` (with `storage.kind: "s3"`, a missing bucket refuses boot rather than writing to the volume); without a `storage` key the `BUCKET_NAME` that `fly storage create` injects is used, else the volume. The endpoint comes from `AWS_ENDPOINT_URL_S3` (`https://t3.storage.dev`) and the region from `AWS_REGION` (`auto` when unset); the SDK takes `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` from the environment by itself (Fly secrets). `"storage": { "kind": "local" }` is the rollback to the volume. At boot the server logs one `object storage` line with the storage kind and the endpoint origin, never the bucket, a key or a credential.

**Existing data.** Core's local storage and `@storyshelf/storage/s3` both use the storage path (`<projectId>/builds/…`, `<projectId>/content/…`, …) as the key, so the volume's tree copies over unchanged. The deploy that adds the bucket switches the app over at once, and until the copy finishes the old objects are missing from the bucket, so run the copy straight after the deploy:

```sh
fly ssh console -a storyshelf -C "/app/migrate-to-s3.sh --dry-run"   # counts (and failed keys), writes nothing
fly ssh console -a storyshelf -C "/app/migrate-to-s3.sh"
```

`migrate-to-s3.sh` copies every stored object under `/data` to the bucket under the same key, except `shelf.db*` (SQLite stays), the scratch directory and half-written temp files. It skips keys the bucket already has, so a run that is cut short can be run again. It prints counts, and one line per key it could not check or copy (`{"failed": "<key>", "reason": "HTTP 408"}`), carrying on past them and exiting 1 if there were any. Clean up only after a run with `"copied":0` and `"failed":0`. Then check that a published Storybook, a screenshot and a diff open on the demo, that a new capture appears in the bucket, and that `du -sh /data` no longer grows apart from `shelf.db`. Only after that, delete the copied directories from the volume by hand (never `shelf.db*`).

**Or re-seed instead of copying.** The demo is rebuildable: run `seed.sh` (the `seed` job does it after a deploy when the fixture changed; delete the demo project first to force it) and the `storyshelf-ui` project refills on the next upload from CI. Then delete the old object directories from the volume.

The adapter's own contract can be checked against a scratch Tigris bucket (never the demo's) with credentials you provide for that run:

```sh
cd packages/storage
LIVE_CLOUD=1 SHELF_S3_BUCKET=<scratch-bucket> AWS_ENDPOINT_URL_S3=https://t3.storage.dev AWS_REGION=auto \
  AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… nubx vitest run src/s3/s3.live.test.ts
```

## Browser on a Fly Sprite (scale to zero)

The VM can render the demo on its own Chromium, or on `chromium@sprite`: a Playwright server on a hibernating [Fly Sprite](https://sprites.dev) that wakes for a build and sleeps afterwards, so the demo VM can stay small. Files: `sprite.ts` (the target, config only), `sprite/` (the Sprite's proxy, start script and `setup.sh`; see `sprite/README.md`).

**Configuration** is Fly secrets only: `fly secrets set FLY_SPRITES_TOKEN=… SPRITE_BROWSER_SECRET=… -a storyshelf` (the secret is at least 16 characters and is also written into the Sprite by `setup.sh`). Optional `SPRITE_BROWSER_NAME` (default `storyshelf-browser`) and `SPRITE_BROWSER_URL` skip the API lookup. With either secret unset the target does not exist and nothing changes; removing them is the rollback. The server logs only whether it is configured, never the token, the secret or the URL.

**Using it.** Select `chromium@sprite` in the demo project's capture settings, or re-seed with `DEMO_BROWSER=chromium@sprite` (seeding recreates the project, so do that deliberately).

## AI insights on Anthropic (off unless the key is set)

The demo can run AI insights (build triage and project health, ADR 0016) on Anthropic: text only, the cheapest model, a small budget. Files: `ai.ts` (`aiFrom`, the profile and budget from the file's `ai.*` keys), `ai.test.ts`, and the wiring in `instance.ts`.

**Configuration** is Fly secrets only: `fly secrets set ANTHROPIC_API_KEY=… -a storyshelf`. It must be a Console API key (`sk-ant-api…`); a Claude subscription or a Claude Code OAuth token is not supported (see `apps/website/src/content/docs/ai/setup.mdx`, "Consumer plans are not supported"). The model and budget are fixed in `ai.ts`, not set by environment variables (#992): `claude-haiku-5-5`, 100,000 tokens a day. There is one profile, `default`: no screenshot is ever sent (vision is off), output is capped at 1000 tokens for triage and 2000 for project health, and a project may make 5 AI calls an hour. With the key unset there is no AI at all (`501 ai-disabled`, no AI pages), so the demo boots as before and removing the secret (`fly secrets unset ANTHROPIC_API_KEY -a storyshelf`) is the rollback. The server logs one `ai insights` line with the model in use (`null` when off), never the key: the provider reads the key from the environment itself when it makes a call, so it is not in any config the app holds, and the boot check (`ai.setup()`) makes no billed call.

**Set the key only with `SHELF_ADMIN_PASSWORD` (and `SHELF_SECRET`) also set.** Without login nobody is a site admin, so any visitor could pick the profile for a project and spend the budget; the daily token and per-project call limits cap that, they do not replace identity. **Using it.** Nothing is enabled for a project by itself. `seed.sh` sets the demo project's AI profile to `default` through the API (only when it is not already set), so the demo shows the AI panels with no manual step. With no key on the server the profile does not exist, so `seed.sh` warns and seeds without AI insights (the CI dry run takes this path). Any other project still needs a site admin to pick the profile under Project settings → AI, and the AI usage page (`/admin/ai`) shows the spend. To spend more, change the budget in `ai.ts` and deploy.
