---
title: Security and data handling
description: What StoryShelf stores, where your data goes, how credentials are protected, and how to harden and report on an instance.
---

StoryShelf is self-hosted, so your data stays where you put it. This page is the short version of what a security review usually asks: what is stored, who can see it, how secrets are protected, what the server connects to, and what you should set before sharing an instance. It links to the pages that go into detail.

:::caution
**Authentication is off by default.** A server scaffolded with no auth leaves the web UI open and project roles unenforced. That is fine on your laptop or a private network; before you share an instance, turn on [authentication](/guides/auth/) and set a strong `SHELF_SECRET` (see [Hardening checklist](#hardening-checklist)).
:::

## What is stored

| What                                                                                 | Where                                           |
| ------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Projects, builds, snapshots, comments, review verdicts, users, memberships, settings | Your **database** (SQLite, Postgres or MySQL)   |
| Screenshots, diff overlays, and the uploaded Storybook builds                        | Your **storage** (local disk, S3, Azure or GCS) |
| Credentials for webhooks, git providers, chat channels and design providers          | The database, **encrypted** (see below)         |
| API tokens and invite links                                                          | The database, **hashed**                        |

A published Storybook is whatever you uploaded: its HTML, scripts and assets, as built. Screenshots show your components rendered with the data your stories contain, so treat the storage like the repository the Storybook came from. How long builds, screenshots and baselines are kept is set by [Retention & purge](/concepts/retention/).

## Who can see it

- **Roles.** Site roles (`admin`, `member`) and per-project roles (`viewer`, `developer`, `approver`, `admin`) decide who can view, upload, approve or administer. See [Roles & tokens](/concepts/roles/).
- **Public builds.** A build is viewable without signing in only if it is marked public or its branch matches the project's `public_branch_regex` (for example `^main$`). Every other build needs at least `viewer` membership. See [Published Storybook](/concepts/publishing/#public-vs-auth-gate).
- **API tokens.** Tokens are per project, shown once when created, stored hashed, and bound to the user who created them: demoting that user downgrades their tokens at once, and a token whose owner was deleted stops working.

## How credentials are protected

- **`SHELF_SECRET`.** The server secret signs login sessions and CSRF tokens, and is the key for AES-256-GCM encryption of the credentials StoryShelf must read back: webhook signing secrets, notification-channel secrets (chat webhook URLs, git tokens, GitHub App private keys), and design-provider credentials. It must be at least 32 random characters, with or without sign-in, or the server refuses to start; the same minimum applies to `SHELF_ADMIN_TOKEN`. Rotate it on purpose with the old value kept as a decrypt-only fallback: see [Rotating the server secret](/guides/deployment/secret-rotation/).
- **Never echoed back.** Stored secrets are not returned by the API or shown again in the UI, and are removed from log lines and error text.
- **Accounts.** Local accounts are invite-only. Invite links are single-use, expire after seven days and are stored hashed; passwords are at least 12 characters; there are no temporary passwords; login failures are generic so they do not reveal which emails exist. Single sign-on (OIDC and SAML), social login and passkeys are available through [Better Auth](https://www.better-auth.com/docs). See [Local accounts](/guides/auth/local/).
- **Webhooks you send** are signed with HMAC so receivers can verify them. See [Webhooks](/guides/webhooks/).
- **Signed Storybook URLs.** The one place a private build can be read without a session is a short-lived, signed, read-only link used by remote browsers. It grants one build's static files and nothing else, is rate-limited, and expires. See [Remote browsers](/guides/remote-browsers/#signed-storybook-urls).

## Running uploaded Storybooks safely

An uploaded Storybook is code from your repository, and StoryShelf runs it in a browser to take screenshots and shows it to reviewers.

- **In the review UI**, a story preview loads only when someone clicks it, in a sandboxed frame with scripts allowed but without access to the app's cookies or storage.
- **Uploads are bounded.** Zips are limited by size, entry count and uncompressed size, and entries with absolute paths or `..` are refused. See [Published Storybook](/concepts/publishing/#limits).
- **Capture runs on your server**, in a browser the server launches. Treat the host as you would any machine that executes your own front-end code; give it only the access it needs.

## Hosting uploaded Storybooks

The server hosts every uploaded Storybook itself. Where it serves the files from is the **hosting mode** (`storybookHosting.mode`, [ADR 0051](https://github.com/GuptaSiddhant/StoryShelf/blob/main/docs/adr/0051-storybook-hosting-modes.md)).

**The default is `trusted`.** With nothing set, Storybooks are served from the app's own origin, at paths like `/projects/<slug>/storybook/build/<id>/`. Script in an uploaded Storybook then runs with the same origin as the app, so it can read the session of whoever opens it and act as them. That makes `trusted` safe only when everyone who can upload is someone you would also trust with every viewer's session: a team that uploads its own builds from its own CI. It is not safe for uploads from forks, contractors or the public. The product image does not change this default.

**`sandboxed`** serves the same paths but answers every uploaded file with `Content-Security-Policy: sandbox allow-scripts allow-popups allow-forms`, never `allow-same-origin`. The Storybook still runs, but in an opaque origin with no access to the app's cookies, storage or API. Private builds are not served directly: the server checks access, then redirects to a short-lived, read-only link (`/_r/<token>/`, at most an hour, one build). Public builds keep their paths.

To choose it, set `"storybookHosting": { "mode": "sandboxed" }` in `storyshelf.server.jsonc` (or `config.storybookHosting` in code). With sign-in on it also needs `SHELF_SECRET`, which signs the read links. An unknown value stops boot; it never falls back to `trusted`.

| Compared                                     | `trusted`   | `sandboxed`                                                     |
| -------------------------------------------- | ----------- | --------------------------------------------------------------- |
| Uploaded script can use the viewer's session | Yes         | No                                                              |
| Storybook addon badges                       | Yes         | No: the addon stays inert                                       |
| [Offline Storybooks](/guides/deployment/)    | Yes         | No                                                              |
| Opening a Storybook outside the app          | Normal page | Normal page, opaque origin: storage-dependent features may fail |
| Screenshot capture and review pages          | Unchanged   | Unchanged                                                       |

Hosting isolation does not replace the protections around capture: the capture worker still runs uploaded code in a browser on your server, in every mode. A `subdomain` mode (one origin per build) exists in the library but needs wildcard DNS and TLS you provision yourself; the image does not offer it yet.

## What the server connects to

StoryShelf makes outbound connections only for the integrations you configure:

- git providers (GitHub, GitLab) for commit statuses and comments
- chat (Slack, Teams), email (SMTP or an HTTP API) and the webhooks you add
- single-sign-on and OAuth providers
- the design provider (Figma), if enabled
- an AI provider, if you configure one: AI is off until a site admin picks a profile for a project, and only that provider receives data. See [Privacy and safety](/ai/privacy/)
- remote browsers or a Playwright farm, if you use them
- the npm registry, once a day, to show the latest published release on the admin Server tab. The request is a plain read of the `@storyshelf/app` package page: it carries no instance id, no origin and no project data, and a failure is silent. Set `updateCheck.enabled` to `false` in `storyshelf.server.jsonc` on an air-gapped install and nothing is sent
- your own OpenTelemetry collector, if you set an endpoint: traces and metrics go there and nowhere else. See [Observability](/guides/observability/)

### URLs that projects set

Project admins set some of those URLs: webhooks, Slack and Teams channels, GitLab hosts and the GitHub Enterprise Server API base (every GitHub request a project's integration makes, github.com included, goes through the same check). The server refuses any of them that is not `https`, or that resolves to a loopback, private (RFC 1918), link-local (such as a cloud metadata service), unique-local, CGNAT, multicast or unspecified address, IPv4 or IPv6. A webhook is checked when it is saved and the check runs again on every send, because DNS can change. The request connects to the address that was checked, and a redirect is checked as a new destination (at most three hops). A refusal logs only the URL's origin and a reason code, never the resolved address.

URLs the operator configures (AI providers, remote browsers, storage endpoints, SMTP) are not affected. To let projects reach a self-hosted GitLab, GitHub Enterprise Server or Mattermost on a private network, list its exact host (or `host:port`) in `outbound.allowHosts` of the config file (or `config.outbound.allowHosts` in code). The list is opt-in and exact (no wildcards or ranges), and the server logs it at startup as host names. A listed host may resolve to a private address, and it may use plain `http` only when `outbound.allowHttp` is also `true`. A cloud metadata service (`169.254.169.254`, `fd00:ec2::254`, `metadata.google.internal`) is refused even when listed, and every redirect hop is checked again against the list. See [Configuration](/guides/config/#outbound-urls-set-by-projects).

There is no analytics or telemetry in the server, and the only update check is the opt-out lookup above. The web UI ships its own scripts, styles and fonts and loads nothing from a CDN; the only content it can show from elsewhere is a profile picture, when your sign-in provider supplies one. The one exception is the API console at `/api/v1/docs`, which loads one pinned Swagger UI release from jsDelivr with Subresource Integrity hashes. Portal pages send `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: DENY`, and a strict script policy: only scripts that carry the nonce of that one response run (`script-src 'nonce-…' 'strict-dynamic'; object-src 'none'; base-uri 'none'`). A script that a reverse proxy injects into a page is refused, and a proxy must not cache portal HTML, because a cached page reuses its nonce. Styles are not restricted. Every answer sends `X-Content-Type-Options: nosniff`.

### The capture browser's network

A local capture browser (Chromium, Firefox or WebKit) sends its web traffic through a proxy inside the runner, loopback requests included; Chromium and Firefox keep WebRTC on that proxy too, and WebKit's WebRTC UDP is not routed (see [Deployment](/guides/deployment/#capture-network)). The build's own files come from the runner's loopback server as before. A plain `http` request is fetched through the same outbound check as the URLs above, and an `https` or `wss` connection is tunnelled only to an address that passed it (public addresses, or a host in `outbound.allowHosts`), with each redirect checked again; the runner never decrypts the tunnelled traffic. Anything the check refuses is blocked, whether a page, a service worker or a WebSocket asked for it, so public fonts and images still load and the browser keeps its cache. Remote browsers are not affected: they reach the build over their own network. Run the capture worker where its network is isolated too (see [Deployment](/guides/deployment/#capture-network)).

## Hardening checklist

1. **Turn on authentication** for any instance more than one person reaches, and choose [how people sign in](/guides/auth/).
2. **Set `SHELF_SECRET`** to 32 or more random characters (`openssl rand -hex 32`) and keep it in your secret store. Plan how you would [rotate it](/guides/deployment/secret-rotation/).
3. **Set `publicBaseUrl`** in the config file (or confirm the address on **System**), so links and notifications point at the right host. See [Public origin](/guides/config/#public-origin).
4. **Serve it over HTTPS**, in front of the server (a load balancer or reverse proxy); the [cloud modules](/guides/deployment/cloud/) serve HTTPS (the AWS module with your `domain_name`, GCP and Azure on the platform's own domain).
5. **Keep tokens narrow.** A token has the role of the user who created it, so create the CI token from an account that is only a `developer` on that project, not a project or site admin. Keep `SHELF_ADMIN_TOKEN` out of routine uploads.
6. **Limit who is a project `admin` or `approver`**, and who can reach the storage bucket and the database directly.
7. **Pick what is public on purpose.** Leave `public_branch_regex` empty unless you want a branch's Storybook open to everyone.
8. **Isolate the capture worker's network.** It runs uploaded code in a browser: give it egress to the internet only, with no route to internal services (see [Deployment](/guides/deployment/#capture-network)).
9. **Back up** the database and the storage together, or use [baseline export](/guides/portability/) for the baselines.
10. **Stay current.** StoryShelf is pre-1.0 and security fixes go into the latest release only, so upgrade before reporting an issue on an older version.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through [GitHub security advisories](https://github.com/GuptaSiddhant/StoryShelf/security/advisories/new) with the affected package and version, steps to reproduce, and the impact you expect. You will get an acknowledgement within five business days, an assessment and a plan in the private advisory, and a coordinated disclosure window of 90 days. The full policy, including what is in scope, is in [SECURITY.md](https://github.com/GuptaSiddhant/StoryShelf/blob/main/SECURITY.md).
