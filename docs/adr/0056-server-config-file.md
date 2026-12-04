# ADR 0056: One Reviewable Server Config File; Environment for Secrets

## Status

Accepted (2026-12-04, owner). The owner asked on 2026-12-03 for "a reviewable file. Only secrets
should be in env, all other config should be in code that can be tracked by git if operator wants",
reviewed this record and accepted it on 2026-12-04, with breaking changes allowed before launch.
Amends ADR 0050 (the Terraform modules take one `config` object instead of per-setting variables).

## Context

The server's only configuration channel for the published image is the environment:

- **Server-side settings.** Code on `main` (2026-12-04) reads about 95 distinct `SHELF_*` names on the
  server side, plus the CLI's own. The largest groups:
  - `SHELF_AUTH_*` (11 sign-in texts);
  - `SHELF_REMOTE_BROWSER_*` (8);
  - `SHELF_DATABASE_*` (8);
  - `SHELF_SMTP_*` (6).
- **Twelve operator limits** go through the `OPERATOR_SETTINGS` registry
  (`packages/core/src/config-env.ts`, #1529, #1548). The rest are read one by one in
  `apps/server-image/env.ts`.
- **About 13 of the names are secrets.** The rest are tuning, branding and switches.

Problems this causes, all measured or seen in December 2026:

1. **Nothing reviews an `.env`.** It is gitignored, so a retention or concurrency change has no diff
   and no reviewer. On a PaaS it lives in a dashboard.
2. **A typo is ignored silently.** The docs carried three setting names that no code read (#1557).
   Each of those snippets started a server on defaults the operator didn't choose.
3. **Every new setting widens every deploy surface.** It needs a new env name, docs row, Terraform
   variable in three modules, and Fly secret. The Terraform `limits` maps exist only to pass env names
   through.
4. **Some options can't be expressed in env at all.** The stock image cannot turn on subdomain
   hosting (`storybookHosting: { mode: "subdomain", baseDomain }`, ADR 0051). `SHELF_STORYBOOK_HOSTING`
   takes only `trusted` or `sandboxed`. Each nested option would need yet another flattened name.
5. **Secrets and settings share one channel.** That makes it hard to say which values must never
   be logged, committed or shown in the admin UI's "effective configuration" (#1530).

Facts about the deploy targets (from the 3 Dec walkthrough): five of six common setups run the stock
image unchanged:

- a laptop;
- a VM with Compose;
- a PaaS: Fly, Render, Railway, DigitalOcean App Platform, Coolify;
- Kubernetes;
- the Terraform modules on ECS, Cloud Run and Container Apps.

They can deliver a file in three ways:

- a mounted file: Compose, Kubernetes ConfigMap, Fly `[[files]]`, Render secret files;
- one environment variable holding the content: Railway, DigitalOcean, ECS, Cloud Run, Terraform;
- `COPY` in a three-line Dockerfile `FROM` the image: anywhere.

The sixth setup is a `create-storyshelf` project, with code and a lockfile (`defineShelfInstance`).

## Decision

1. **One config file, `storyshelf.server.jsonc`.** It holds every non-secret server setting.
   - It is JSON with comments, so it is data, not code.
   - It has a `$schema` generated from one registry, giving editor autocomplete and hover docs.
   - Each setting has exactly one home: the file or the environment, never both.
2. **The environment holds only three kinds of value:**
   - **Secrets**, under fixed names, each with a `<NAME>_FILE` variant that reads the value from a
     mounted file (Docker and Kubernetes secrets). The list is closed and generated from the registry:
     - `SHELF_SECRET`, `SHELF_SECRET_PREVIOUS`;
     - `SHELF_ADMIN_PASSWORD`, `SHELF_ADMIN_TOKEN`;
     - the OIDC client secret;
     - SMTP and SES passwords;
     - `SHELF_GITHUB_APP_PRIVATE_KEY`, `SHELF_GITLAB_TOKEN`;
     - `SHELF_FIGMA_CLIENT_SECRET`;
     - `SHELF_VAPID_PRIVATE_KEY`;
     - `SHELF_REMOTE_BROWSER_TOKEN`, and `SHELF_REMOTE_BROWSER_ENDPOINT`, because an endpoint URL
       can carry a credential in its query or user info;
     - `SHELF_AZURE_CONNECTION_STRING`;
     - the provider's own `ANTHROPIC_API_KEY`.
   - **Platform-injected values**, whatever their name: `PORT`, `DATABASE_URL` (which carries a
     password), `AWS_*` and the cloud SDK chains.
   - **Locating the file**, plus a short list of break-glass switches that an operator must flip
     without a commit:
     - `SHELF_SERVER_CONFIG` (path), or `SHELF_SERVER_CONFIG_JSON` (content, for platforms without
       file mounts);
     - `SHELF_LOG_LEVEL`;
     - `SHELF_SWITCH_STORIES_VETO`;
     - `SHELF_SECRET_MIGRATE`;
     - `SHELF_ALLOW_SERVERLESS`;
     - `SHELF_ALLOW_OLD_NAMES`, until it is removed in the first release of 2027 (it never applies
       to the names this ADR removes; see 7).

   Every other server-side `SHELF_*` name is removed (see 7).

3. **Where the file is found, first match wins:**
   1. `SHELF_SERVER_CONFIG_JSON`;
   2. `SHELF_SERVER_CONFIG`;
   3. `/app/config/storyshelf.server.jsonc` in the image;
   4. `./storyshelf.server.jsonc` beside a `create-storyshelf` project's `package.json`.

   No file is valid: every setting has a default, so `docker run` with two secrets still works.
   Setting both variables refuses boot.

4. **Validation before anything starts.** The parsed file is checked against the same zod schemas
   `createShelfApp` uses.
   - An unknown key, a wrong type, or a secret-shaped key (one of the names in 2, or a key whose name
     ends in `password`, `secret`, `token` or `privateKey`) refuses boot. The error names the key path
     and never the value.
   - A URL-valued key whose value carries a credential refuses boot the same way. That means user
     info, or a query parameter named like a secret (`key`, `token`, `apikey`, `access_token`,
     `signature`, `password`). Credentials go in the secret variables of 2.
   - `storyshelf-server doctor` runs the same check without starting the server.
   - `storyshelf-server config print` shows the effective configuration, with each value's source
     (file, default or environment). Secrets show only as `set`/`unset`, and any URL value shows
     origin only (`redactUrlForLog`). #1530's admin tab renders the same
     data.
5. **Optional dependencies through fixed kinds, never module names.** Pluggable parts (`database`,
   `storage`, `remoteBrowsers`, `imageEngine`, notifiers) take a `kind` from a closed table owned by
   the code (for example `"storage": { "kind": "s3", "bucket": "…" }`).
   - Each kind maps to a lazy `import()` of a subpath of our own packages, plus its peer list.
   - The file can never name an arbitrary module or path to import.
   - In the stock image every kind's dependencies are present (#1556 keeps that list exact).
   - In a `create-storyshelf` project a missing peer gives `missingPeerHint`'s error, which names the
     config key that needed it and the install line.
6. **Code projects read the same file.** `defineShelfInstance(async (env, file) => options)` receives
   the parsed file and may override it in code.
   - Custom adapters, logic and per-environment branches belong here.
   - Moving from the image to a code project is copying the file, not translating env names.
   - `create-storyshelf` writes a starter file. We do not accept a second format (`.ts`, YAML) for the
     same file.
7. **Migration: a breaking change before 1 Jan 2027, without shims** (ADR 0049 and ADR 0053
   amendments).
   - The release that ships the file adds every removed name to `RENAMED_SETTINGS` with its key path,
     so boot refuses an old name and says where it moved.
   - **`SHELF_ALLOW_OLD_NAMES=1` does not apply to these names.** Today it turns the refusal into a
     warning and the old value is then ignored, so a removed security setting would fall back to its
     default without anyone noticing. For example, `SHELF_STORYBOOK_HOSTING=sandboxed` would become
     `trusted`. The names this ADR removes always refuse boot. The override keeps working only for
     the older renames already in `RENAMED_SETTINGS`.
   - `storyshelf-server config migrate` reads the current environment and prints the equivalent file
     plus the remaining secret variables.
   - Terraform modules take one `config` object (HCL, validated against the schema) and pass it as
     `SHELF_SERVER_CONFIG_JSON`. Their per-setting variables and `limits` maps go.
8. **`package.json` keeps only the `storyshelf.server` entry pointer.** The client's
   `.storybook/storyshelf.json` stays as it is. The CLI is a client in CI, where environment variables
   are the norm, so it is out of scope.

## Example

```jsonc
{
  "$schema": "https://storyshelf.dev/schema/server/0.19.json",
  "publicBaseUrl": "https://shelf.example.com",
  "database": { "kind": "postgres", "poolMax": 10 }, // URL and password: DATABASE_URL
  "storage": { "kind": "s3", "bucket": "acme-shelf" }, // credentials: the AWS SDK chain
  "storybookHosting": { "mode": "subdomain", "baseDomain": "stories.example.com" },
  "auth": { "oidc": { "issuer": "https://login.example.com", "clientId": "shelf" } },
  "capture": { "concurrency": 2, "retries": 1 },
  "retention": { "purgeTtlDays": 30, "branchTtlDays": 14 },
  "trustProxy": 1,
  "notifications": {
    "smtp": { "host": "smtp.example.com", "port": 587, "from": "shelf@example.com" },
  },
  "branding": { "name": "Acme Shelf", "logoUrl": "https://example.com/logo.svg" },
}
```

## Consequences

- **Reviewable.** A settings change is a diff, and secrets are visibly elsewhere.
- **Fail-closed.** A misspelled setting refuses boot instead of being ignored, which ends the #1557
  failure mode.
- **Smaller deploy surfaces.**
  - Terraform modules lose about 30 variables.
  - The Helm chart (#1558) renders one ConfigMap from `values.yaml`.
  - The image can express every option, subdomain hosting included.
- **The `$schema` needs hosting per minor version**, on the website, and a test that keeps the
  published schema and the zod schemas identical.
- **Every existing deployment must migrate once, before launch.** `config migrate` and the refusal
  messages are the whole migration path. The release is `Breaking:`, with an upgrade guide section.
- **One registry carries each setting's key path, schema, default, docs text and secret flag.** It
  replaces `OPERATOR_SETTINGS` and the hand-written reads in `apps/server-image/env.ts`. The docs
  settings table and the docs check from #1557 are generated from it.
- **Alternatives rejected:**
  - **A TypeScript config file** cannot be passed through one variable or a Helm or Terraform
    template, and cannot be validated without running it. Code projects keep TypeScript through
    `defineShelfInstance`.
  - **Overloading `package.json`** clashes with the client's `storyshelf` key, and the stock image
    has no package of the operator's.
  - **Keeping env and adding a file as an optional second source** leaves two homes per setting, which
    is the unreviewable state this ADR removes.

## Plan (each a task issue once accepted)

1. The registry and schema generation. No behavior change: the env names still work.
2. The file loader, validation, `doctor` and `config print`.
3. The image switches over: env names removed and refused with their key path; `config migrate`.
4. The Terraform modules' `config` object; the Fly demo's `fly.toml` `[[files]]`.
5. Docs: a configuration reference generated from the registry; the deployment guides; the upgrade
   guide.

All five steps form one epic with an epic branch. Steps 1–2 change no behavior and can land in
`main` before the 24 Dec freeze. Steps 3–5 are breaking, which the owner allowed on 2026-12-04;
they land in the last release before 1 Jan 2027, or, if they slip, as the first breaking change after
launch with shims per ADR 0053.
