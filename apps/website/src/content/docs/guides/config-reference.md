---
title: Configuration reference
description: Every key of storyshelf.server.jsonc with its type, default and example, the secrets that stay in the environment, and the kinds of pluggable parts.
---

This page is generated from the server settings registry, the same source as the
[JSON Schema](/guides/config/#the-config-file) your editor reads, so it lists exactly the keys
`storyshelf.server.jsonc` accepts. Every setting has one home: the file, or for a secret the
environment. To change this page, change the registry and run
`nub packages/core/scripts/server-config-reference.ts`.

## Settings in the file

### Server

#### `publicBaseUrl`

The address people open, which links and notifications use. Unset, the server asks an admin to confirm the detected origin.

- **Type:** URL
- **Default:** none
- **Example:** `"https://shelf.example.com"`

#### `dataDir`

Directory for SQLite, local storage and scratch files (default `/data` in the image).

- **Type:** text
- **Default:** `"/data"`
- **Example:** `"/data"`

#### `trustProxy`

Proxies that may name the client: a hop count, a list of IPs or CIDRs, or `fly`. Unset trusts none, except on Fly, where it is `fly`; `false` opts out there.

- **Type:** whole number, 1 to 10 or `"fly"` or list of text or `false`
- **Default:** none
- **Example:** `1`

#### `shutdownGraceSeconds`

Seconds the SIGTERM drain may take before running jobs are handed back. Set it a few seconds below the platform's stop timeout (3 on Fly, else 30).

- **Type:** whole number, 0 or more
- **Default:** none
- **Example:** `25`

#### `serverTiming`

`true` sends a `Server-Timing` header (total, database and storage time) on every response (default `false`).

- **Type:** `true` or `false`
- **Default:** `false`
- **Example:** `true`

### Storybook hosting

#### `storybookHosting.mode`

Where published Storybooks are served and how uploaded code is isolated (ADR 0051).

- **Type:** `"trusted"` or `"sandboxed"` or `"subdomain"`
- **Default:** `"trusted"`
- **Example:** `"subdomain"`

#### `storybookHosting.baseDomain`

The domain content hosts live under, with `subdomain` hosting. Only the config file can set it.

- **Type:** text
- **Default:** none
- **Example:** `"stories.example.com"`

### Outbound URLs

#### `outbound.allowHosts`

Exact hostnames, or `host:port`, that project URLs may reach even on a private address.

- **Type:** list of text
- **Default:** none
- **Example:** `["gitlab.internal.example.com"]`

#### `outbound.allowHttp`

`true` lets the hosts in `outbound.allowHosts` use plain `http`.

- **Type:** `true` or `false`
- **Default:** `false`
- **Example:** `true`

### updateCheck

#### `updateCheck.enabled`

`false` turns off the daily lookup of the latest published release that the admin Server tab shows; set it on an air-gapped install. The request carries no instance id and no origin (default `true`). Only the config file can set it.

- **Type:** `true` or `false`
- **Default:** `true`
- **Example:** `false`

### Observability

#### `observability.enabled`

Turn OpenTelemetry export on or off. Unset, it is on when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

- **Type:** `true` or `false`
- **Default:** none
- **Example:** `true`

#### `observability.metricsIntervalMs`

Milliseconds between metric exports.

- **Type:** whole number, 1 or more
- **Default:** none
- **Example:** `60000`

### Database

#### `database.kind`

Which database: SQLite on the data directory (default), Postgres or MySQL at `DATABASE_URL`, or Postgres with RDS IAM login. Unset, it follows the scheme of the platform's `DATABASE_URL`, else SQLite.

- **Type:** `"sqlite"` or `"postgres"` or `"mysql"` or `"postgres-rds-iam"`
- **Default:** `"sqlite"`
- **Example:** `"postgres"`

#### `database.poolMax`

Most connections in the Postgres pool.

- **Type:** whole number, 1 or more
- **Default:** none
- **Example:** `10`

#### `database.ca`

PEM of the CA that signs the database's certificate. Set this or `database.caFile`, not both.

- **Type:** text
- **Default:** none
- **Example:** `"-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----"`

#### `database.caFile`

Path of a PEM file with the CA that signs the database's certificate.

- **Type:** text
- **Default:** none
- **Example:** `"/etc/ssl/rds-global-bundle.pem"`

#### `database.host`

RDS IAM login: the database host.

- **Type:** text
- **Default:** none
- **Example:** `"shelf.cluster-abc.eu-west-1.rds.amazonaws.com"`

#### `database.user`

RDS IAM login: the database user.

- **Type:** text
- **Default:** none
- **Example:** `"shelf"`

#### `database.name`

RDS IAM login: the database name.

- **Type:** text
- **Default:** none
- **Example:** `"shelf"`

#### `database.region`

RDS IAM login: the AWS region (else `AWS_REGION`).

- **Type:** text
- **Default:** none
- **Example:** `"eu-west-1"`

#### `database.port`

RDS IAM login: the database port.

- **Type:** whole number, 1 to 65535
- **Default:** `5432`
- **Example:** `5432`

### Storage

#### `storage.kind`

Which object store: the data directory (default), S3-compatible, Google Cloud Storage or Azure Blob. Unset, it is the data directory, or S3 where Fly's `BUCKET_NAME` is set.

- **Type:** `"local"` or `"s3"` or `"gcs"` or `"azure"`
- **Default:** `"local"`
- **Example:** `"s3"`

#### `storage.bucket`

The S3 or GCS bucket. Credentials come from the cloud SDK's own chain (`AWS_*`, Application Default Credentials).

- **Type:** text
- **Default:** none
- **Example:** `"acme-shelf"`

#### `storage.account`

Azure Blob: the storage account, signed in with the host's managed identity (`AZURE_CLIENT_ID` picks a user-assigned one).

- **Type:** text
- **Default:** none
- **Example:** `"acmeshelf"`

#### `storage.container`

Azure Blob: the container; required with Azure.

- **Type:** text
- **Default:** none
- **Example:** `"storyshelf"`

### Authentication

#### `auth.mode`

`password` (default) signs in the local admin; `none` opens every route and must be chosen explicitly.

- **Type:** `"password"` or `"none"`
- **Default:** `"password"`
- **Example:** `"password"`

#### `auth.admin.email`

The local admin's email (default `admin@example.com`).

- **Type:** text
- **Default:** `"admin@example.com"`
- **Example:** `"admin@example.com"`

#### `auth.readOnlyAccounts`

Emails of shared accounts that sign in and read but never write.

- **Type:** list of text
- **Default:** none
- **Example:** `["demo@example.com"]`

#### `auth.oidc.issuer`

The OIDC provider's issuer URL (a `create-storyshelf` project's sign-in).

- **Type:** URL
- **Default:** none
- **Example:** `"https://login.example.com"`

#### `auth.oidc.clientId`

The OIDC client id.

- **Type:** text
- **Default:** none
- **Example:** `"shelf"`

### Branding and sign-in text

#### `branding.name`

The portal's name in the sidebar and title.

- **Type:** text
- **Default:** none
- **Example:** `"Acme Shelf"`

#### `branding.logoUrl`

URL of the sidebar logo.

- **Type:** text
- **Default:** none
- **Example:** `"https://example.com/logo.svg"`

#### `branding.signIn.title`

Page title (default “Sign in”).

- **Type:** text
- **Default:** none
- **Example:** `"Acme Shelf"`

#### `branding.signIn.subtitle`

Subtitle under the title.

- **Type:** text
- **Default:** none
- **Example:** `"Visual review"`

#### `branding.signIn.passwordLabel`

Password field label.

- **Type:** text
- **Default:** none
- **Example:** `"Password"`

#### `branding.signIn.passwordPlaceholder`

Password field placeholder.

- **Type:** text
- **Default:** none
- **Example:** `"Your password"`

#### `branding.signIn.submitLabel`

Submit button label.

- **Type:** text
- **Default:** none
- **Example:** `"Sign in"`

#### `branding.signIn.ssoLabelTemplate`

SSO button template; must contain `{label}`.

- **Type:** text
- **Default:** none
- **Example:** `"Continue with {label}"`

#### `branding.signIn.helpText`

Help text under the form.

- **Type:** text
- **Default:** none
- **Example:** `"Ask IT for access."`

#### `branding.signIn.footerText`

Footer text on the card.

- **Type:** text
- **Default:** none
- **Example:** `"Acme Inc."`

#### `branding.signIn.publicLink.href`

A link under the sign-in form to public content: an `https:` URL or a same-origin path.

- **Type:** text
- **Default:** none
- **Example:** `"/_/demo/"`

#### `branding.signIn.publicLink.label`

The public link's text.

- **Type:** text
- **Default:** `"Browse without an account"`
- **Example:** `"Browse the demo"`

### Capture

#### `capture.enabled`

`false` runs hosting only, with no browser (the `-hosting` image sets it).

- **Type:** `true` or `false`
- **Default:** `true`
- **Example:** `false`

#### `capture.concurrency`

Stories captured at once per browser. Unset, the runner sizes it from the host.

- **Type:** whole number, 1 or more
- **Default:** none
- **Example:** `2`

#### `capture.navigationTimeoutMs`

Milliseconds a story's page may take to load. Unset, sized from the host.

- **Type:** whole number, 1 or more
- **Default:** none
- **Example:** `30000`

#### `capture.recycleBrowserEvery`

Restart the browser after this many stories; unset or 0 never does.

- **Type:** whole number, 0 or more
- **Default:** none
- **Example:** `500`

#### `capture.reusePages`

Reuse a page between stories (default `true`).

- **Type:** `true` or `false`
- **Default:** `true`
- **Example:** `false`

#### `capture.assetCacheSeconds`

Browser-private freshness of signed capture assets, in seconds. `0` (default) sends `no-store`.

- **Type:** whole number, 0 to 3600
- **Default:** `0`
- **Example:** `60`

#### `capture.viewports`

Default viewports, each a name with a width and height (`name:WIDTHxHEIGHT`).

- **Type:** list of object
- **Default:** none
- **Example:** `[{"name":"desktop","width":1280,"height":800},{"name":"mobile","width":375,"height":667}]`

### Image engine

#### `imageEngine.kind`

The PNG codec: `pngjs` (pure JavaScript, the default) or `sharp`.

- **Type:** `"pngjs"` or `"sharp"`
- **Default:** `"pngjs"`
- **Example:** `"sharp"`

#### `imageEngine.diffWorkers`

Worker threads for image diffs; `0` diffs on the main thread. Unset, one fewer than the CPUs.

- **Type:** whole number, 0 or more
- **Default:** none
- **Example:** `3`

### Remote browsers

#### `remoteBrowsers[].kind`

Which remote browser: `remote` (Playwright or CDP at an endpoint) or `azure-playwright` (an Azure Playwright Workspace).

- **Type:** `"remote"` or `"azure-playwright"`
- **Default:** none
- **Example:** `"remote"`

#### `remoteBrowsers[].protocol`

How the endpoint is driven; declared, never inferred.

- **Type:** `"playwright"` or `"cdp"`
- **Default:** none
- **Example:** `"playwright"`

#### `remoteBrowsers[].reach`

How the browser reaches the Storybook: through the connection (`loopback`, Playwright only) or a signed URL on the public origin (`url`).

- **Type:** `"loopback"` or `"url"`
- **Default:** none
- **Example:** `"loopback"`

#### `remoteBrowsers[].name`

The target's name half (`chromium@<name>`); never `azure`.

- **Type:** text
- **Default:** `"remote"`
- **Example:** `"grid"`

#### `remoteBrowsers[].engines`

The engines the remote browser runs.

- **Type:** list of `"chromium"` or `"firefox"` or `"webkit"` or `"chrome"`
- **Default:** `["chromium"]`
- **Example:** `["chromium","firefox"]`

#### `remoteBrowsers[].sessions`

Browser sessions the endpoint may run at once.

- **Type:** whole number, 1 or more
- **Default:** `1`
- **Example:** `4`

#### `remoteBrowsers[].maxConnections`

Most connections this process opens to the endpoint at once.

- **Type:** whole number, 1 or more
- **Default:** none
- **Example:** `2`

### Retention

#### `retention.purgeTtlDays`

Days after which the daily sweep purges finished builds. Unset leaves the build purge off.

- **Type:** whole number, 1 or more
- **Default:** none
- **Example:** `30`

#### `retention.branchTtlDays`

Days a branch's baselines are kept after its last build (default 30). `null` keeps them.

- **Type:** whole number, 1 or more or `null`
- **Default:** `30`
- **Example:** `14`

#### `retention.insightsTtlDays`

Days insight rows are kept (default 180). `null` keeps them.

- **Type:** whole number, 1 or more or `null`
- **Default:** `180`
- **Example:** `90`

#### `retention.aiUsageTtlDays`

Days AI usage rows are kept (default 400). `null` keeps them.

- **Type:** whole number, 1 or more or `null`
- **Default:** `400`
- **Example:** `400`

#### `retention.expiredAuthTtlDays`

Days after expiry that session and verification rows are deleted (default 7). `null` keeps them.

- **Type:** whole number, 1 or more or `null`
- **Default:** `7`
- **Example:** `7`

### Uploads

#### `uploads.maxBytes`

Largest upload the server accepts, in bytes (default 1 GiB).

- **Type:** whole number, 1 or more
- **Default:** `1073741824`
- **Example:** `500000000`

#### `uploads.maxUnzippedBytes`

Most uncompressed bytes an uploaded Storybook zip may expand to (default 2 GiB).

- **Type:** whole number, 1 or more
- **Default:** `2147483648`
- **Example:** `4294967296`

#### `uploads.maxZipEntries`

Most entries an uploaded Storybook zip may hold (default 50000).

- **Type:** whole number, 1 or more
- **Default:** `50000`
- **Example:** `100000`

### Builds

#### `builds.supersedeOnCreate`

`true` cancels the older in-flight builds a new build supersedes, for projects with that on (default `false`).

- **Type:** `true` or `false`
- **Default:** `false`
- **Example:** `true`

### AI insights

#### `ai.model`

The Anthropic model for AI insights (default `claude-haiku-5-5`). AI is on only when `ANTHROPIC_API_KEY` is set; the key itself is never read here.

- **Type:** text
- **Default:** `"claude-haiku-5-5"`
- **Example:** `"claude-haiku-5-5"`

#### `ai.dailyTokens`

Tokens AI insights may spend a day, across all projects (default 100000).

- **Type:** whole number, 1 or more
- **Default:** `100000`
- **Example:** `100000`

#### `ai.callsPerProjectPerHour`

AI calls one project may make in an hour (default 5).

- **Type:** whole number, 1 or more
- **Default:** `5`
- **Example:** `5`

### Notifications

#### `notifications.smtp.host`

SMTP host; with `notifications.smtp.from`, email is sent through it.

- **Type:** text
- **Default:** none
- **Example:** `"smtp.example.com"`

#### `notifications.smtp.port`

SMTP port (default 587).

- **Type:** whole number, 1 to 65535
- **Default:** `587`
- **Example:** `587`

#### `notifications.smtp.secure`

`true` opens TLS at connect (port 465); otherwise STARTTLS is used when offered.

- **Type:** `true` or `false`
- **Default:** `false`
- **Example:** `false`

#### `notifications.smtp.user`

SMTP user name.

- **Type:** text
- **Default:** none
- **Example:** `"shelf"`

#### `notifications.smtp.from`

Sender address of every email.

- **Type:** text
- **Default:** none
- **Example:** `"shelf@example.com"`

#### `notifications.ses.region`

Amazon SES: the region (else `AWS_REGION`).

- **Type:** text
- **Default:** none
- **Example:** `"eu-west-1"`

#### `notifications.ses.user`

Amazon SES: the SMTP user name.

- **Type:** text
- **Default:** none
- **Example:** `"AKIA…"`

#### `notifications.ses.from`

Amazon SES: the sender address.

- **Type:** text
- **Default:** none
- **Example:** `"shelf@example.com"`

#### `notifications.vapid.publicKey`

Web push (ADR 0048): the VAPID public key; push is off without both keys.

- **Type:** text
- **Default:** none
- **Example:** `"BEl6…"`

#### `notifications.vapid.subject`

Web push: a `mailto:` or `https:` contact; required with the keys.

- **Type:** text
- **Default:** none
- **Example:** `"mailto:ops@example.com"`

### Integrations

#### `integrations.disabled`

Built-in integration kinds not offered (`slack`, `teams`, `figma`, …).

- **Type:** list of text
- **Default:** none
- **Example:** `["teams","figma"]`

### Design tools

#### `design.figma.clientId`

Figma OAuth app: the client id.

- **Type:** text
- **Default:** none
- **Example:** `"abc123"`

### Git hosts

#### `git.github.appId`

The server's GitHub App id; with the private key it is a git connection.

- **Type:** text
- **Default:** none
- **Example:** `"123456"`

#### `git.github.apiUrl`

GitHub Enterprise Server's API URL (default github.com's).

- **Type:** URL
- **Default:** none
- **Example:** `"https://github.example.com/api/v3"`

#### `git.gitlab.host`

The GitLab instance (default `https://gitlab.com`).

- **Type:** URL
- **Default:** `"https://gitlab.com"`
- **Example:** `"https://gitlab.example.com"`

#### `git.gitlab.tokenExpires`

The GitLab token's expiry date (YYYY-MM-DD); required with the token.

- **Type:** text
- **Default:** none
- **Example:** `"2027-06-30"`

#### `git.configFile`

Path of a JSON file of further git connections and links (ADR 0054).

- **Type:** text
- **Default:** none
- **Example:** `"/app/config/git.json"`

## Secrets in the environment

A secret is never in the file. Each name below is read from the environment, or from the file a
`<NAME>_FILE` variable points to where the entry says so. The list is closed.

- `SHELF_SECRET` (`secret`): Signs sessions and Storybook URLs and encrypts stored credentials; at least 32 characters.
- `SHELF_SECRET_PREVIOUS` (`previousSecret`): The secret `secret` replaced, used only to decrypt credentials during a rotation.
- `SHELF_ADMIN_TOKEN` (`adminToken`): Bootstrap site-admin bearer token for the API and `storyshelf-server` commands; never mints sessions; at least 32 characters.
- `SHELF_AZURE_CONNECTION_STRING` (`storage.connectionString`): Azure Blob: a connection string, used instead of a managed identity.
- `SHELF_ADMIN_PASSWORD` (`auth.admin.password`): The local admin's password; required with `auth.mode` `password`.
- `SHELF_OIDC_CLIENT_SECRET` (`auth.oidc.clientSecret`): The OIDC client secret.
- `SHELF_REMOTE_BROWSER_ENDPOINT` (`remoteBrowsers[].endpoint`): The remote browser's endpoint (`ws(s)://`, or `http(s)://` with CDP). A secret: its query or user info can carry a credential.
- `SHELF_REMOTE_BROWSER_TOKEN` (`remoteBrowsers[].token`): Bearer token sent to the remote browser endpoint.
- `SHELF_SMTP_PASS` (`notifications.smtp.password`): SMTP password.
- `SHELF_SES_SMTP_PASS` (`notifications.ses.password`): Amazon SES: the SMTP password.
- `SHELF_VAPID_PRIVATE_KEY` (`notifications.vapid.privateKey`): Web push: the VAPID private key.
- `SHELF_FIGMA_CLIENT_SECRET` (`design.figma.clientSecret`): Figma OAuth app: the client secret.
- `ANTHROPIC_API_KEY` (`ai.apiKey`): The provider's own `ANTHROPIC_API_KEY` (a Console API key); AI insights are off without it.
- `SHELF_GITHUB_APP_PRIVATE_KEY` (`git.github.privateKey`): The GitHub App's private key (PEM). Also read from the file named by `SHELF_GITHUB_APP_PRIVATE_KEY_FILE`.
- `SHELF_GITLAB_TOKEN` (`git.gitlab.token`): A GitLab access token for the server's connection. Also read from the file named by `SHELF_GITLAB_TOKEN_FILE`.

## Other environment variables

These locate the file or are break-glass switches an operator flips without a commit. Platform
values (`PORT`, `DATABASE_URL`, `AWS_*`, the cloud SDK variables) are read as the platform defines
them.

- `SHELF_LOG_LEVEL`: The log level.
- `SHELF_SWITCH_STORIES_VETO`: Turns story switching off for every project (ADR 0052).
- `SHELF_SECRET_MIGRATE`: Re-encrypts credentials under the new secret at boot.
- `SHELF_ALLOW_SERVERLESS`: Allows a runner on a serverless host.
- `SHELF_SERVER_CONFIG`: Path of the config file.
- `SHELF_SERVER_CONFIG_JSON`: The config file's content, for platforms without file mounts.
- `SHELF_ALLOW_OLD_NAMES`: Boots with a warning while renamed names are set (#1308); removed in the first release of 2027.

## Kinds of pluggable parts

A part's `kind` comes from a closed list; the file never names a module. In the stock image every
kind's packages are installed. In a `create-storyshelf` project, install the ones a kind needs.

### `database`

- `sqlite`: SQLite (`node:sqlite`) on the data directory. Needs no extra packages.
- `postgres`: Postgres at `DATABASE_URL` (postgres.js). Needs `postgres`.
- `mysql`: MySQL at `DATABASE_URL` (mysql2). Needs `mysql2`.
- `postgres-rds-iam`: RDS or Aurora Postgres with short-lived IAM tokens. Needs `postgres`, `@aws-sdk/rds-signer`.

### `storage`

- `local`: Files on the data directory. Needs no extra packages.
- `s3`: S3 or an S3-compatible store. Needs `@aws-sdk/client-s3`, `@aws-sdk/lib-storage`.
- `gcs`: Google Cloud Storage. Needs `@google-cloud/storage`.
- `azure`: Azure Blob Storage. Needs `@azure/identity`, `@azure/storage-blob`.

### `remoteBrowsers`

- `remote`: One generic remote browser over Playwright or CDP (`remoteBrowser`). Needs no extra packages.
- `azure-playwright`: An Azure Playwright Workspace (`PLAYWRIGHT_SERVICE_URL` and its token). Needs no extra packages.

### `imageEngine`

- `pngjs`: Pure JavaScript PNG codec; runs anywhere. Needs no extra packages.
- `sharp`: libvips through sharp; faster on large screenshots. Needs `sharp`.

### `notifiers`

- `smtp`: Email through an SMTP server. Needs `nodemailer`.
- `ses`: Email through Amazon SES's SMTP interface. Needs `nodemailer`.
