---
title: Docker Compose
description: Self-host StoryShelf with Docker Compose, local Postgres, and filesystem storage.
---

The simplest self-hosted deploy: one container, no cloud dependencies. Every stable release publishes
`ghcr.io/guptasiddhant/storyshelf` for `linux/amd64` and `linux/arm64`, with an SBOM and provenance
attestation. The same image is mirrored to Docker Hub as `docker.io/guptasiddhant/storyshelf`, from
the first release that has the mirror configured. The examples below use the GHCR name.

:::caution
The container image is published from v0.12.0. Until that release, build it from the repository's [Dockerfile](https://github.com/GuptaSiddhant/StoryShelf/blob/main/apps/server-image/Dockerfile).
:::

## Quick start

```sh
# Generate SHELF_SECRET once and store it safely: it encrypts stored credentials, so every later run on
# the same volume needs the same value.
export SHELF_SECRET="$(openssl rand -hex 32)"
# Choose a private admin password (at least 12 characters); it is not echoed.
printf 'Admin password: '; stty -echo; read -r SHELF_ADMIN_PASSWORD; stty echo; echo
export SHELF_ADMIN_PASSWORD
docker run -p 127.0.0.1:3000:3000 -v storyshelf:/data -e SHELF_SECRET -e SHELF_ADMIN_PASSWORD \
  ghcr.io/guptasiddhant/storyshelf
```

Open `http://localhost:3000` and sign in as `admin@example.com` with your `SHELF_ADMIN_PASSWORD` (the port is
published on this machine only; drop `127.0.0.1:` to expose it). Sign-in is on by default: without
`SHELF_ADMIN_PASSWORD`, or with a `SHELF_SECRET` that is unset or shorter than 32 characters, the image refuses to
start and names the variable. To try it without sign-in, put `"auth": { "mode": "none" }` in the [config file](#settings) in place of
`SHELF_ADMIN_PASSWORD` (every route is open, and the log warns that it listens on all addresses). The image keeps SQLite and uploaded files on
the `/data` volume and captures with its bundled Chromium. It runs as a non-root user under `tini`, and its
`HEALTHCHECK` calls `/api/v1/health`.

## Tags

| Tag                                     | Contents                                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `:<version>`, `:latest`                 | The app and Chromium for server-side capture.                                                                    |
| `:<version>-hosting`, `:latest-hosting` | No browser, capture off (`capture.enabled: false`, set in the image's own config file): hosting and review only. |

Pin `:<version>` in production. A `next` build is never pushed.

## Settings

Every non-secret setting lives in one file, `storyshelf.server.jsonc` (ADR 0056). The environment holds
only secrets, values the platform injects (`PORT`, `DATABASE_URL`, `AWS_*`), the file's location and a few
break-glass switches. Each setting has one home: a key set in the file and by its old variable refuses boot.

- **Where the image looks**, first match wins: `SHELF_SERVER_CONFIG_JSON` (the content), `SHELF_SERVER_CONFIG`
  (a path), then `/app/config/storyshelf.server.jsonc`. With no file every setting has its default, which is
  why the quick start above needs only two secrets.
- **Mount it**: put the file in your project and bind-mount it read-only. The image runs as a non-root
  user, so make the file world-readable (`chmod 644`).
- **Editor completion**: start the file with a `$schema` line. Your editor then completes and checks every key.

```jsonc
// storyshelf.server.jsonc
{
  "$schema": "https://storyshelf.dev/schema/server/0.19.json", // use your image's minor version
  "publicBaseUrl": "http://localhost:3000",
  "retention": { "purgeTtlDays": 30, "branchTtlDays": 30 },
  "capture": { "concurrency": 2 },
}
```

Every key, with its type, default and example, is in the [configuration reference](/guides/config-reference/).
The secrets that stay in the environment:

| Variable                                                                                                                     | Effect                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHELF_SECRET`                                                                                                               | At least 32 characters; signs sessions and encrypts stored credentials. Required with sign-in.                                                                                                                                                                |
| `SHELF_SECRET_PREVIOUS`, `SHELF_SECRET_MIGRATE=true`                                                                         | Rotate `SHELF_SECRET` without losing stored credentials: see [Rotating the server secret](/guides/deployment/secret-rotation/).                                                                                                                               |
| `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`                                                                                  | Bootstrap the local admin (needs `SHELF_SECRET`), and the site-admin API token (at least 32 characters).                                                                                                                                                                               |
| `DATABASE_URL`                                                                                                               | `postgres://…` or `mysql://…`, carrying the password. Unset: SQLite at `/data/shelf.db`. The file's `database` keys add the CA, pool size or RDS IAM login. See [Verify the database certificate](/guides/deployment/cloud/#verify-the-database-certificate). |
| `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_*`                                                                                 | S3-compatible storage credentials and endpoint, from the AWS SDK chain. The bucket is `storage.bucket` in the file.                                                                                                                                           |
| `SHELF_OIDC_CLIENT_SECRET`, `SHELF_SMTP_PASS`, `SHELF_SES_SMTP_PASS`, `SHELF_VAPID_PRIVATE_KEY`, `SHELF_FIGMA_CLIENT_SECRET` | Secrets of the features whose other settings are in the file (`auth.oidc`, `notifications`, `design.figma`).                                                                                                                                                  |
| `SHELF_GITHUB_APP_PRIVATE_KEY[_FILE]`, `SHELF_GITLAB_TOKEN[_FILE]`                                                           | A server-wide git connection for merge gates and pull-request comments (the ids and hosts are `git.*` keys): see [Server-wide connection from configuration](/guides/merge-gate/#server-wide-connection-from-configuration). Prefer the `_FILE` form.         |
| `SHELF_REMOTE_BROWSER_ENDPOINT`, `SHELF_REMOTE_BROWSER_TOKEN`                                                                | The remote browser's endpoint (it can carry a credential) and Bearer token; the rest is the `remoteBrowsers` list. See [Remote browsers](/guides/remote-browsers/).                                                                                           |
| `PLAYWRIGHT_SERVICE_URL`, `PLAYWRIGHT_SERVICE_ACCESS_TOKEN`                                                                  | Adds `chromium@azure` (Azure Playwright Workspaces, experimental). Off unless both are set.                                                                                                                                                                   |
| `ANTHROPIC_API_KEY`                                                                                                          | Turns AI insights on. Set it only with sign-in on.                                                                                                                                                                                                            |

Check a file before you start the container, and see what the server will run with:

```sh
docker run --rm -v "$PWD/storyshelf.server.jsonc:/app/config/storyshelf.server.jsonc:ro" \
  ghcr.io/guptasiddhant/storyshelf storyshelf-server doctor
docker run --rm -v "$PWD/storyshelf.server.jsonc:/app/config/storyshelf.server.jsonc:ro" \
  -e SHELF_SECRET ghcr.io/guptasiddhant/storyshelf storyshelf-server config print
```

`doctor` validates the file and the settings without starting anything. `config print` lists every
setting with its source (`file`, `env` or `default`); a secret shows only as `set` or `unset`, and a URL
shows its origin only. A mistyped key, a wrong type, a secret in the file or a URL that carries a credential
refuses boot, naming the key path and never the value.

## Compose file

```yaml
services:
  storyshelf:
    image: ghcr.io/guptasiddhant/storyshelf:<version> # pin a version in production
    ports:
      - "3000:3000"
    volumes:
      - storyshelf-data:/data
      # The settings, one reviewable file you keep in git (see Settings).
      - ./storyshelf.server.jsonc:/app/config/storyshelf.server.jsonc:ro
    environment:
      # Set both in the shell or an .env file; generate SHELF_SECRET once and keep it.
      - SHELF_SECRET=${SHELF_SECRET:?set SHELF_SECRET to at least 32 random characters}
      # Postgres instead of SQLite (the file's "database" keys add the CA or pool size):
      # - DATABASE_URL=postgres://storyshelf:password@db:5432/storyshelf
      # Auth — see /guides/auth/. To run without sign-in, drop the SHELF_ADMIN_PASSWORD line below and
      # put "auth": { "mode": "none" } in the file (the image refuses to start with both).
      - SHELF_ADMIN_PASSWORD=${SHELF_ADMIN_PASSWORD:?set SHELF_ADMIN_PASSWORD (at least 12 characters)}
volumes:
  storyshelf-data:
```

With the file beside the Compose file, `docker compose up` needs no other settings. Only `SHELF_GITHUB_APP_PRIVATE_KEY` and `SHELF_GITLAB_TOKEN` have a `_FILE` form today (for a Docker or Kubernetes secret); the other secrets are plain variables.

## Keep it running

Captures run in the background after an upload. Run the container on a host that does not stop it when traffic stops; if you move it to Fly, Render or Railway, read [Keep one instance running](/guides/deployment/#keep-one-instance-running) first.

## Published Storybook subdomains

Subdomain hosting is one block of the file, with a wildcard DNS record and TLS certificate for the base domain (ADR 0051):

```jsonc
{ "storybookHosting": { "mode": "subdomain", "baseDomain": "stories.example.com" } }
```

```txt
*.stories.example.com  →  your.server
```

Then `https://<lowercase-build-id>.stories.example.com` serves one build (one DNS label under the base domain, so the single wildcard record and certificate cover it), and `https://<slug>.stories.example.com` redirects to the project on the portal. The same key also works in the Terraform `config` object and the Helm `config` value. See [Deployment](/guides/deployment/#published-storybook-subdomains).

## Auth

- **Local accounts** — invite-only (`SHELF_ADMIN_PASSWORD` ≥ 12 bootstraps the first admin; its email is `auth.admin.email`).
- **Social / enterprise SSO / passkeys** — GitHub, Google, Entra, Keycloak, Okta, SAML, WebAuthn (see [Auth](/guides/auth/)).
- **None** — for VPN-protected deployments: set `auth.mode` to `none` in the file explicitly; the image never turns sign-in off because a variable is missing.

For cloud targets see [AWS](/guides/deployment/aws/), [Azure](/guides/deployment/azure/), and [GCP](/guides/deployment/gcp/). The [cloud assembly guide](/guides/deployment/cloud/) covers swapping each layer independently across Vercel, Cloudflare, Bun, and Lambda.
