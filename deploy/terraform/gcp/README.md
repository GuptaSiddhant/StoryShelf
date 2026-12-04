# StoryShelf on Google Cloud (Terraform module)

Runs the published StoryShelf image (`ghcr.io/guptasiddhant/storyshelf`) on Cloud Run, with Cloud SQL
Postgres on a private IP, a GCS bucket and Secret Manager. It builds no image. ADR 0050 describes
the decision; this page is the reference.

## Use it

Pin a release with a git source (`?ref=v<version>`), and give `image_version` the same version:

```hcl
module "storyshelf" {
  source = "git::https://github.com/GuptaSiddhant/StoryShelf.git//deploy/terraform/gcp?ref=v0.12.0"

  name          = "storyshelf"
  project_id    = "my-gcp-project"
  region        = "us-central1"
  image_version = "0.12.0"
}
```

Each stable release also attaches `storyshelf-terraform-<version>.tar.gz` (the whole
`deploy/terraform/` folder). Upgrade by changing both versions together. A runnable example is in
`examples/minimal/`.

## What it creates

| Part     | Resources                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Network  | VPC and subnet for Direct VPC egress, private services range (or your own network)                                              |
| Compute  | One Cloud Run service of identical copies, running as its own service account                                                   |
| Database | Cloud SQL Postgres 16, **private IP only**, TLS verified, an unprivileged app role (or your own URL)                            |
| Storage  | GCS bucket: private, versioned, public access prevented                                                                         |
| Secrets  | Secret Manager: `SHELF_SECRET`, `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`, the database URL and the database admin's password |
| db-init  | A Cloud Run job, with its own service account, that creates the app's database role on apply                                    |
| Image    | Artifact Registry remote repository that proxies ghcr.io (Cloud Run cannot pull it)                                             |

The module enables the APIs it needs (`run`, `storage`, `secretmanager`, `artifactregistry`, and
`sqladmin`, `servicenetworking`, `compute` for the database) and leaves them on at destroy.

## Inputs

| Name                                                                                  | Default                                   | Meaning                                                                                                        |
| ------------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `name`                                                                                | required                                  | Name prefix, 2-20 characters                                                                                   |
| `project_id`                                                                          | required                                  | GCP project                                                                                                    |
| `image_version`                                                                       | required                                  | Release version of the image (no `v`)                                                                          |
| `region`                                                                              | `us-central1`                             | Must match the provider's region                                                                               |
| `image_repository`                                                                    | `""`                                      | A full registry path (your mirror). Empty creates the ghcr.io proxy                                            |
| `public_base_url`                                                                     | `""`                                      | `SHELF_PUBLIC_BASE_URL` for a domain you map yourself; empty means the service's `run.app` URL                 |
| `network` / `subnetwork`                                                              | `""`                                      | Existing VPC and subnet (self links). Empty creates them                                                       |
| `cpu` / `memory`                                                                      | `2` / `4Gi`                               | Capture renders in the container: do not go much lower                                                         |
| `min_instances` / `max_instances`                                                     | `1` / `1`                                 | Identical copies; every copy serves and consumes the queue (ADR 0006)                                          |
| `database_pool_size`                                                                  | `10`                                      | Connections per copy: `max_instances` x this must fit the database's limit                                     |
| `shutdown_grace_seconds`                                                              | `8`                                       | See "Shutdown"                                                                                                 |
| `operator_settings`                                                                   | `{}`                                      | Optional `SHELF_*` limits by variable name; see "Operator settings"                                            |
| `existing_database_url_secret_id`                                                     | `""`                                      | A Postgres URL in Secret Manager; no database is created                                                       |
| `database_tier`                                                                       | `db-custom-1-3840`                        | Created database only                                                                                          |
| `database_disk_size_gb`                                                               | `10`                                      | Created database only                                                                                          |
| `deletion_protection`                                                                 | `true`                                    | Protects the database and service; `false` also empties the bucket on destroy                                  |
| `database_init_image`                                                                 | Docker Hub `postgres:16-alpine` by digest | Image of the `db-init` job (needs `psql` 15+); it receives the admin password, so pin a mirror by digest       |
| `github_app_id` / `github_app_private_key_secret_id`                                  | `""`                                      | Server-wide GitHub App connection (both or none; see "Git connections")                                        |
| `github_api_url`                                                                      | `""`                                      | GitHub Enterprise Server API base; empty means github.com                                                      |
| `gitlab_token_secret_id` / `gitlab_token_expires`                                     | `""`                                      | Server-wide GitLab connection (both or none)                                                                   |
| `gitlab_host`                                                                         | `""`                                      | GitLab base URL; empty means gitlab.com                                                                        |
| `remote_browser_endpoint_secret_id` / `remote_browser_token_secret_id`                | `""`                                      | Optional remote browser (secret references; the token is optional, the endpoint is not; see "Remote browsers") |
| `remote_browser_protocol` / `remote_browser_reach`                                    | `""`                                      | Declared, never inferred: `playwright` or `cdp`, and `loopback` or `url`. Required with the endpoint           |
| `remote_browser_engines`, `remote_browser_sessions`, `remote_browser_max_connections` | `""`, `0`, `0`                            | Engines (default `chromium`), parallel pages and most connections per copy; `0` leaves the image default       |
| `admin_email`                                                                         | `admin@example.com`                       | Local admin login email (`SHELF_ADMIN_EMAIL`)                                                                  |
| `labels`                                                                              | `{}`                                      | Added to every resource that supports them                                                                     |

## Outputs

`url`, `service_name`, `gcs_bucket`, `db_instance`, `db_private_ip`, `database_url_secret_id`,
`database_admin_password_secret_id`, `db_init_job_name`,
`admin_token_secret_id`, `admin_password_secret_id`, `service_account_email` and `service_account_roles`. Secret outputs are
Secret Manager ids (references), never values; the database URL and its password are not an output.

## Secrets

Secrets reach Cloud Run as Secret Manager references (`value_source.secret_key_ref`).

- **`SHELF_SECRET`, `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`** and both database passwords (the admin's
  and the app role's) are generated. What lands in the Terraform state: all of these values, including
  the app role's password inside the database URL. Keep the state in an encrypted backend with
  restricted access.
- **Sign-in.** The image turns sign-in on from `SHELF_ADMIN_PASSWORD` and `SHELF_SECRET`, and the module always
  sets both, so the app never boots open. Read the password with
  `gcloud secrets versions access latest --secret "$(terraform output -raw admin_password_secret_id)"`
  and sign in as `admin@example.com` (or `admin_email`).
- Read the admin token with
  `gcloud secrets versions access latest --secret "$(terraform output -raw admin_token_secret_id)"`.
- **Existing database:** put a `postgres://` URL in a secret and pass its id as
  `existing_database_url_secret_id`. The module creates no database or private services range. Set
  `network` and `subnetwork` if the database is private; the network path is yours.

## Service account roles

The app runs as `service_account_email` with exactly these grants (output `service_account_roles`).
Nothing is granted at project level:

| Resource                                                                                                         | Role                                 |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| The storybook bucket                                                                                             | `roles/storage.objectUser`           |
| Each app secret (`SHELF_SECRET`, `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`, the database URL, any git secrets) | `roles/secretmanager.secretAccessor` |

The database admin's password is not among them. Only the `db-init` job's own service account
(`<name>-db-init`) reads it, with `roles/secretmanager.secretAccessor` on that secret and the database
URL and nothing else. The identity running Terraform starts the job, so it needs `run.jobs.run` and
may act as that service account, as it does for the app's.

Cloud Run writes the container's logs itself, and the database is reached over its private IP with a
password from Secret Manager, so no logging or Cloud SQL role is needed. Anyone can reach the
service (`allUsers` has `roles/run.invoker`, ingress from all), so the app's sign-in is its only
gate: the module generates `SHELF_ADMIN_PASSWORD`, and the image refuses to boot without it. Put Cloud Armor
or IAP in front yourself if the service must not be reachable at all.

## Database

Cloud SQL has **no public IP** (`ipv4_enabled = false`, `ssl_mode = ENCRYPTED_ONLY`). It takes a
private address from a reserved range through private services access, and Cloud Run reaches it with
Direct VPC egress (`PRIVATE_RANGES_ONLY`, so only private traffic uses the VPC). Remove access by
destroying the stack; there is no firewall rule to loosen.

**The app verifies the server certificate.** The instance uses a CAS-issued server certificate
(`server_ca_mode = GOOGLE_MANAGED_CAS_CA`), the URL says `sslmode=verify-full`, and the module passes
the instance's CA as `SHELF_DATABASE_CA`, so the password is never sent to a peer that cannot prove it is
the instance. The URL connects by the private IP, which the CAS certificate names; there is no DNS
record for the instance on private services access. _Unverified:_ no live run has confirmed the
certificate check against a real instance yet. An existing database URL brings its own TLS settings
(see the deployment docs, "Verify the database certificate").

## Database roles

The app does not log in as an administrator. Two logins:

**Names differ by cloud:** on AWS the admin is `shelf_admin` and the app logs in as `shelf`; on GCP and Azure the admin is `shelf` and the app logs in as `shelf_app`, because renaming an existing admin would replace the server or the user that owns the tables.

- **`shelf`** is created through the Cloud SQL API, which makes it a member of `cloudsqlsuperuser`.
  It is the operators' admin. Its password is in its own secret (output
  `database_admin_password_secret_id`), which the app's service account cannot read. The name stays
  `shelf` so an existing stack keeps its user: renaming would replace it, and on a stack from 0.17 or
  earlier it owns the app's tables.
- **`shelf_app`** is the app's role, in `DATABASE_URL`. It is an ordinary role (no `CREATEROLE`, no
  `CREATEDB`, not in `cloudsqlsuperuser`) with all rights on the `shelf` database and its `public`
  schema, and it owns the tables the app creates.

**First boot needs no operator step.** The `db-init` Cloud Run job (output `db_init_job_name`) runs
as its own service account, which can read exactly the admin password and the database URL. It logs
in as `shelf` over TLS verified against the instance's CA (`sslmode=verify-full` by the private IP),
then idempotently creates `shelf_app` (or resets its password to the one in the database URL) and
grants it the database and the `public` schema. Its image (`database_init_image`) is
`postgres:16-alpine` from Docker Hub, pinned by digest because it receives the admin password.

Terraform runs the job and waits for it to succeed (`run_execution_token`, a `google-beta` argument:
configure `provider "google-beta"` like `provider "google"`, as `examples/minimal` does). It runs when
the job is created and again whenever an input it reads changes (the script, the image, the
instance's address or either password's secret version); the service depends on it, so a revision
that logs in as `shelf_app` never starts before the role exists. Its logs are under the job in Cloud
Run. The service pins the database URL's secret version, so a new URL rolls a new revision.

**Upgrading a stack from 0.17 or earlier**, where the app logged in as `shelf` and so `shelf` owns its
tables: `db-init` also hands every table, view and sequence that `shelf` owns in `public` to
`shelf_app` (it grants `shelf_app` to `shelf` to be allowed to). The apply adds the admin password's
secret, rewrites the database URL and rolls a new revision; nothing else changes.

> **Unverified.** `db-init` has been run against a local Postgres 16 with a non-superuser admin
> (fresh install, upgrade with existing tables, and a second run), and the module passes
> `terraform validate`, but it has not yet run against a real Cloud SQL instance.

With `existing_database_url_secret_id` the module runs no `db-init`: give it a URL for an
unprivileged role.

## Capture, scaling and shutdown

- **Capture runs in the container** (the image ships Chromium). The module builds no browser
  service. To render in an existing remote browser as well, see "Remote browsers" below.
- **The queue consumers poll in the background**, so the service sets `cpu_idle = false` (CPU stays
  allocated between requests) and `min_instances >= 1` (validated). Without them captures stall.
  The serverless check (`isServerlessHost`) looks only for AWS Lambda, Vercel and Netlify, so it
  never warns on Cloud Run (which sets `K_SERVICE`); these two settings are what keep captures running.
- **Scaling** is more identical copies between `min_instances` and `max_instances`. Per-copy limits
  (remote-browser connections, rate limits, the AI budget) are in the scaling docs.
- **Shutdown.** Cloud Run sends SIGTERM and stops the container 10 seconds later; that period is not
  configurable. The app drains running captures for `shutdown_grace_seconds`
  (`SHELF_SHUTDOWN_GRACE_SECONDS`, 1-8, default 8), then hands the rest back to the queue. The process
  exits when that bounded shutdown ends, so even the largest value leaves 2 seconds of margin inside
  Cloud Run's window. A copy killed anyway loses its lease: the job is retried unless
  that attempt was its last one, in which case the job fails, its build fails and admins are alerted.

## Domain and TLS

The service has the `*.run.app` HTTPS origin. For your own domain, map it yourself (a load balancer or
a Cloud Run domain mapping) and pass `public_base_url`. Without it the app gets the service's
deterministic URL (`https://<name>-app-<project number>.<region>.run.app`), so session cookies are
`Secure` and links point at the real origin.

## Git connections

Optional, for merge gates and pull-request comments without anyone pasting a key (ADR 0054). Create
the GitHub App's private key, or a GitLab group or project access token (`api` scope), as a
Secret Manager secret yourself, then pass its reference. Terraform holds only the reference, so the key
and the token never enter configuration or state; the app reads them as
`SHELF_GITHUB_APP_PRIVATE_KEY` and `SHELF_GITLAB_TOKEN`. The service account gets `roles/secretmanager.secretAccessor` on exactly these secrets. A half-set connection fails the plan,
and the image refuses to boot on one too, naming the variable and never its value. Rotating a key is
a new secret version and a new revision.

```sh
gcloud secrets create shelf-github-app-key --data-file=app.private-key.pem
```

## Remote browsers

Set `remote_browser_endpoint_secret_id` to add one remote browser target (`chromium@remote`) beside the
bundled Chromium. The image reads it from `SHELF_REMOTE_BROWSER_*` and refuses to start when the
configuration is half set or malformed, naming the variable and never its value.

- The endpoint (`ws(s)://...`, which can carry a key) and the optional token are Secret Manager secrets
  you create outside Terraform, so their values never enter configuration or state. They reach the
  container as secret references, and the service account may read exactly those secrets.
- `remote_browser_protocol` (`playwright` or `cdp`) and `remote_browser_reach` (`loopback` or `url`) are
  declared, never inferred, and required with the endpoint. `reach = "url"` makes the browser open a
  signed Storybook URL on the public origin; the module always sets `SHELF_SECRET` and
  `SHELF_PUBLIC_BASE_URL`, so it is available. `loopback` needs the `playwright` protocol.
- `remote_browser_max_connections` caps connections per copy (`SHELF_REMOTE_BROWSER_MAX_CONNECTIONS`).
  The plan's own limit is shared by every copy, so divide it by `max_instances`.
- Projects opt in to the target under Settings, Capture. See the remote browsers guide on the website.

## Operator settings

`operator_settings` is a map of `SHELF_*` variables the image reads (#1529), for limits that are otherwise
code options. Only the keys you set reach the container; an unset key keeps the image's default, and the
image refuses to start on a bad value, naming the setting. Other keys are rejected by the plan.

```hcl
operator_settings = {
  SHELF_PURGE_TTL_DAYS    = "30"
  SHELF_BRANCH_TTL_DAYS   = "off"
  SHELF_MAX_UPLOAD_BYTES  = "500MB"
  SHELF_DEFAULT_VIEWPORTS = "desktop:1280x800,mobile:375x667"
}
```

| Key | Meaning |
| --- | --- |
| `SHELF_PURGE_TTL_DAYS` | Days after which the daily sweep purges finished builds (off while unset) |
| `SHELF_BRANCH_TTL_DAYS`, `SHELF_INSIGHTS_TTL_DAYS`, `SHELF_AI_USAGE_TTL_DAYS`, `SHELF_EXPIRED_AUTH_TTL_DAYS` | Retention in days; `off` keeps the rows |
| `SHELF_MAX_UPLOAD_BYTES`, `SHELF_MAX_UNZIPPED_BYTES` | Upload and expanded-zip limits, in bytes or with a unit (`500MB`, `2GiB`) |
| `SHELF_MAX_ZIP_ENTRIES` | Most entries in an uploaded zip |
| `SHELF_SUPERSEDE_ON_CREATE` | `true` cancels in-flight builds a new build supersedes |
| `SHELF_CAPTURE_ASSET_CACHE_SECONDS` | Browser-private freshness of signed capture assets (0-3600) |
| `SHELF_DEFAULT_VIEWPORTS` | `name:WIDTHxHEIGHT`, comma-separated |

## Image contract

| Variable                                                                                         | Source                               | Status |
| ------------------------------------------------------------------------------------------------ | ------------------------------------ | ------ |
| `SHELF_PUBLIC_BASE_URL`, `SHELF_TRUST_PROXY`, `SHELF_ADMIN_EMAIL`                                | module                               | read   |
| `SHELF_DATABASE_CA`                                                                              | the created instance's server CA     | read   |
| `DATABASE_URL`, `SHELF_DATABASE_POOL_MAX`                                                        | Secret Manager, `database_pool_size` | read   |
| `SHELF_SECRET`, `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`                                      | Secret Manager                       | read   |
| `SHELF_GCS_BUCKET`, `GOOGLE_CLOUD_PROJECT`                                                       | the created bucket                   | read   |
| `SHELF_SHUTDOWN_GRACE_SECONDS`                                                                   | `shutdown_grace_seconds`             | read   |
| The `SHELF_*` keys of `operator_settings`                                                        | `operator_settings` (optional)       | read   |
| `SHELF_GITHUB_APP_ID`, `SHELF_GITHUB_API_URL`, `SHELF_GITLAB_HOST`, `SHELF_GITLAB_TOKEN_EXPIRES` | git inputs (optional)                | read   |
| `SHELF_GITHUB_APP_PRIVATE_KEY`, `SHELF_GITLAB_TOKEN`                                             | Secret Manager references (optional) | read   |
| `SHELF_REMOTE_BROWSER_ENDPOINT`, `SHELF_REMOTE_BROWSER_TOKEN`                                    | Secret Manager references (optional) | read   |
| `SHELF_REMOTE_BROWSER_PROTOCOL`, `_REACH`, `_ENGINES`, `_SESSIONS`, `_MAX_CONNECTIONS`           | `remote_browser_*` inputs (optional) | read   |

The image selects Google Cloud Storage from `SHELF_GCS_BUCKET` (credentials from the service account via
Application Default Credentials) and refuses to boot when another storage backend is also set. The live apply stays behind the
repository variable `LIVE_GCP_MODULE_APPLY`: it is billed, so the owner turns it on. No live GCP run has
confirmed this path yet; the adapter is tested against a faked SDK.

## Checks

CI runs `terraform fmt -check`, `terraform validate` and `tflint` on every module under
`deploy/terraform`. The nightly live-cloud workflow applies `examples/minimal` with the current
release image, smoke-tests it and destroys it.
