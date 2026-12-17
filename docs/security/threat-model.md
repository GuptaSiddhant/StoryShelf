# Threat model

The threat model StoryShelf launches with (#1651, epic #1650). It names what an attacker wants, who the
attacker can be, where trust changes hands, and the control at each of those places. Every control row
names the file that enforces it, and the test that proves it when one exists. It decides what the
abuse-case test tracks C1 to C4 attack, and in what order (section 8).

Written against `main` at the commit that adds this file. The code is the source of truth: where this
file and the code disagree, the code wins and this file is wrong. Update it in the same pull request as
any change to a boundary in section 4.

Reporting a vulnerability: [`SECURITY.md`](../../SECURITY.md). This file is public, so it lists controls
and hardening gaps only. A weakness with an exploit path is reported privately and does not appear here
until its fix has shipped.

## 1. The system in one paragraph

A CI job uploads a built Storybook as a zip with a project token (`packages/cli`). The server
(`packages/app`, a Hono app composed by `createShelfApp`) extracts it into object storage and serves it
back to viewers on one of three hosting modes (ADR 0051). With `testing` on, a job queue in the
database hands the build to a capture runner (`packages/runner`) that opens every story in Chromium,
screenshots it and diffs it against per-branch baselines. People review the result in server-rendered
pages or through `/api/v1`, and the server reports state to git hosts, chat, email, web push and
webhooks. `@storyshelf/mcp` lets an agent read the same API with a user's token.

## 2. Assets

| Asset                                                   | Where it lives                                                                                                                                  | Why it matters                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHELF_SECRET` and the keys derived from it             | Process environment (ADR 0056 keeps secrets out of the config file); `SHELF_SECRET_PREVIOUS` during a rotation                                  | Signs sessions and CSRF tokens; derives a separate HMAC key for each signed-URL purpose (`packages/core/src/utils/storybook-token.ts`); is the AES-256-GCM key for every credential at rest (`packages/core/src/utils/encrypt.ts`). Whoever holds it can mint access to any build and decrypt every stored credential. |
| Sessions                                                | `storyshelf_session` cookie (`__Secure-` over https, `__Host-` in `subdomain` mode; `packages/core/src/types.ts`); session rows in the database | A session acts as its user on every project the user has a role on.                                                                                                                                                                                                                                                    |
| Project API tokens                                      | Shown once, stored as a SHA-256 hash (`packages/core/src/models/token.ts`)                                                                      | A token acts as its owner, limited to one project (`bearerProject`, `packages/app/src/routers/helpers.ts`). CI tokens are the most widely copied credential.                                                                                                                                                           |
| `SHELF_ADMIN_TOKEN`                                     | Process environment                                                                                                                             | Bootstrap credential: site admin, and admin on every project (`requestHasAdminToken`, `packages/app/src/routers/helpers.ts`).                                                                                                                                                                                          |
| Git connection secrets (GitHub App private key, tokens) | Encrypted in the database (`packages/core/src/models/git-connection.ts`)                                                                        | Write access to the repositories the connection covers.                                                                                                                                                                                                                                                                |
| Webhook and chat channel secrets                        | Encrypted in the database (`packages/core/src/models/webhook.ts`, `packages/core/src/models/notification-channel.ts`)                           | Let anyone post to a team's chat, or forge StoryShelf's webhook signature.                                                                                                                                                                                                                                             |
| Private Storybooks                                      | Object storage, under the build's prefix (`packages/core/src/publish/statics.ts`)                                                               | Unreleased product UI. Readable only by project members and holders of a signed grant for that build.                                                                                                                                                                                                                  |
| Baselines and snapshots                                 | Object storage plus database rows (ADR 0009, ADR 0039)                                                                                          | The record of what was approved. Tampering hides a regression; deletion loses history.                                                                                                                                                                                                                                 |
| The database                                            | Operator's SQLite, Postgres or MySQL (`packages/db`)                                                                                            | Users, roles, verdicts, comments, token hashes and encrypted credentials.                                                                                                                                                                                                                                              |
| Storage and database credentials                        | Process environment, read by the adapters (`packages/storage`, `packages/db`)                                                                   | Direct read and write of every build and baseline, bypassing every check in the app.                                                                                                                                                                                                                                   |

## 3. Actors

| Actor                                       | Holds                                                                          | Wants                                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| A0. Anonymous internet                      | Nothing; can reach the portal and, in `subdomain` mode, every content host     | Read private builds, find which projects exist, sign in as someone, flood the server.                                                |
| A1. Signed-in user of another project       | A session with no role on the target project                                   | Read or change a project they are not a member of (IDOR), learn that it exists.                                                      |
| A2. Project member, per role                | `viewer`, `developer`, `approver` or `admin` on one project                    | Act above their role: a viewer approving, a developer changing settings, a project admin becoming site admin.                        |
| A3. Uploader shipping a malicious Storybook | A project token or the `developer` role; controls every byte of the upload     | Run script where it can reach a viewer's session or the portal; escape the extraction root; abuse the capture browser; exhaust disk. |
| A4. Remote browser or runner provider       | The capture URLs it is sent (`/_s/<token>/`), the pages it renders             | Keep reading a build after the capture; learn other builds; tamper with screenshots.                                                 |
| A5. Compromised webhook or chat receiver    | An endpoint a project admin configured                                         | Turn the server's outbound call into a request to internal addresses, steal forwarded credentials, stall delivery.                   |
| A6. Agent using MCP                         | A user's token, plus whatever text comments and story names put in its context | Act beyond the token's role; be steered by injected text.                                                                            |

The site admin and the operator (whoever sets the environment and runs the process) are trusted. A
finding that needs either of them already compromised is out of scope (section 9).

## 4. Trust boundaries

```mermaid
flowchart LR
  anon["A0 anonymous"]
  member["A1/A2 signed-in browser"]
  ci["A3 CI uploader"]
  agent["A6 MCP client"]

  subgraph portal["Portal origin"]
    pages["Pages and /api/v1"]
    token["/_s/ capture · /_r/ read"]
    path["Project path and short link /_/"]
  end
  subgraph content["Content hosts (subdomain mode)"]
    xhost["build-id.baseDomain · /_x/ exchange"]
  end
  subgraph server["Server process"]
    publish["Upload → extract → publish"]
    jobs[("capture_jobs queue")]
    runner["Capture runner (Chromium)"]
    out["Outbound HTTP guard"]
  end
  data[("Database · object storage")]
  remote["A4 remote browser"]
  ext["A5 git, chat, webhooks, push, email"]
  mcp["storyshelf-mcp"]

  anon -- "TB1" --> pages
  member -- "TB1" --> pages
  member -- "TB2" --> path
  member -- "TB2" --> xhost
  anon -- "TB3" --> token
  ci -- "TB1 · TB4" --> publish
  publish --> data
  pages --> jobs --> runner
  runner -- "TB5" --> token
  remote -- "TB5" --> token
  pages -- "TB6" --> out --> ext
  agent -- "TB7" --> mcp -- "TB1" --> pages
  pages -- "TB8" --> data
```

| Boundary                                  | What crosses it                                                      | Where it is enforced                                                                                                                                                                                  |
| ----------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TB1. Internet to portal                   | Sessions, bearer tokens, the admin token, form and API writes        | Middleware order in `packages/app/src/index.tsx`: `hostDispatch`, `sameSiteWrites`, `readOnlyWrites`, `authGate`, `requireProjectVisible`, `requireReview`, then per-route `resolveAuthorizedProject` |
| TB2. Portal origin to uploaded content    | Uploaded HTML and script, rendered to a viewer                       | `storybookHosting` mode (ADR 0051): `sandboxHeaders` and `resourcePolicyHeaders` (`packages/app/src/routers/published-access.ts`), content hosts (`packages/app/src/routers/content-host.ts`)         |
| TB3. Token routes `/_s/`, `/_r/`, `/_x/`  | A token in the URL, standing in for a session                        | `packages/core/src/utils/storybook-token.ts`, `packages/app/src/routers/signed-storybook.ts`, `packages/app/src/routers/read-grants.ts`, `packages/app/src/routers/content-grants.ts`                 |
| TB4. Upload to publish to serve           | An untrusted zip, its file names, its manifest                       | `packages/core/src/publish/extract.ts`, `packages/core/src/publish/complete.ts`, `packages/app/src/routers/published-files.ts`                                                                        |
| TB5. Capture runner to Storybook          | Untrusted script, run by a server-side browser                       | `packages/runner/src/pages.ts`, `packages/runner/src/launch.ts`, `packages/runner/src/remote/`                                                                                                        |
| TB6. Server to outbound HTTP              | Requests to URLs a project admin set, and to operator-set services   | `packages/common/src/http/outbound.ts`, `packages/common/src/http/outbound-fetch.ts`, `packages/common/src/http/http.ts`                                                                              |
| TB7. MCP to API                           | Tool calls carrying a user's token; API answers fed to an LLM        | `packages/mcp/src/http.ts`, `packages/mcp/src/capabilities.ts`                                                                                                                                        |
| TB8. Server to data at rest, logs, traces | Credentials, tokens and secrets that must not leave in readable form | `packages/core/src/utils/encrypt.ts`, `packages/common/src/redact/redact.ts`, `packages/common/src/tracing/tracing.ts`                                                                                |

## 5. Abuse cases

STRIDE: **S**poofing, **T**ampering, **R**epudiation, **I**nformation disclosure, **D**enial of service,
**E**levation of privilege. Status: **Tested** means the named test asserts the refusal; **Partly**
means some variants are asserted; **C1** to **C4** means the abuse case is not yet attacked by a test
and is assigned to that track; **Accepted** is a documented decision.

Paths are relative to `packages/` unless they start with `docs/`.

### TB1. Internet to portal

| ID   | S/T/R/I/D/E | Abuse                                                                             | Control                                                                                                                                                                                                                 | Proof                                                                                                                            | Status |
| ---- | ----------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1.1  | S           | Forge a session cookie                                                            | Database sessions, no cookie cache (`auth/src/engine.ts`); refuses to start with a secret under 32 characters or with `BETTER_AUTH_SECRETS` set (`auth/src/engine/secret.ts`)                                           | `auth/src/engine/secret.test.ts`, `auth/src/sessions.test.ts`                                                                    | Tested |
| 1.2  | S           | Session fixation; old session still valid after sign-in or sign-out               | Engine session handling (`auth/src/engine.ts`, `auth/src/sessions.ts`)                                                                                                                                                  | `app/src/routers/session-boundary.integration.test.ts`                                                                                                             | Tested |
| 1.3  | E           | A1 reads or writes another project's data (IDOR)                                  | `resolveAuthorizedProject` and `assertRole` answer 404 for no role, 403 for too little (`app/src/routers/helpers.ts`); pages through `requireProjectVisible` (`app/src/middleware/require-visible.ts`)                  | `app/src/routers/project-visibility.integration.test.ts`, `app/src/routers/settings-access.integration.test.ts`                  | Partly |
| 1.4  | E           | A2 acts above their role                                                          | Role lists `VIEW_ROLES`, `DEVELOPER_ROLES`, `APPROVER_ROLES` (`app/src/routers/builds.handlers.ts`) checked by `enforceRole` (`app/src/routers/helpers.ts`)                                                             | `app/src/routers/role-escalation.integration.test.ts`, `app/src/routers/token-roles.test.ts`                                              | Tested |
| 1.5  | E           | A project token used on another project, or after its owner lost the role         | `bearerProject` refuses another project; `tokenProjectRole` uses the owner's current role (`app/src/routers/helpers.ts`)                                                                                                | `app/src/routers/token-abuse.integration.test.ts`, `app/src/routers/token-roles.test.ts`                                                           | Tested |
| 1.6  | E           | Guess or misuse `SHELF_ADMIN_TOKEN`                                               | Constant-time compare (`requestHasAdminToken`, `app/src/routers/helpers.ts`); `/api/v1` per-IP floor (`apiLimits`, `app/src/index.tsx`); cannot cast a verdict (`resolveReviewer`)                                      | `app/src/routers/token-abuse.integration.test.ts`, `app/src/routers/build-reviews.integration.test.ts`                                   | Tested |
| 1.7  | T           | Cross-site write with the victim's session cookie (CSRF)                          | `sameSiteWrites` on every path, `/api/v1` included (`app/src/middleware/same-site-writes.ts`); session-bound tokens on page writes (`app/src/middleware/csrf.ts`, `CSRF_PATHS` in `app/src/routes/write-protection.ts`) | `app/src/routes/write-protection.test.ts`, `app/src/routers/write-origin.integration.test.ts`, `app/src/middleware/csrf.test.ts` | Tested |
| 1.8  | S           | Login CSRF: sign the victim in as the attacker                                    | `SIGN_IN_PATHS` judged with no cookie (`app/src/middleware/same-site-writes.ts`)                                                                                                                                        | `app/src/routers/session-boundary.integration.test.ts`                                                                                        | Tested |
| 1.9  | S           | A request with both `Authorization` and a session cookie gets the cookie's rights | `resolveRequestUser` ignores the session whenever `Authorization` is present (`app/src/middleware/auth-gate.ts`)                                                                                                        | `app/src/middleware/request-session.test.ts`                                                                                     | Tested |
| 1.10 | E           | Self sign-up, or registering a rogue identity provider                            | `disableSignUp: true` (`auth/src/engine.ts`); SSO management paths disabled (`SSO_MANAGEMENT_PATHS`, `auth/src/engine/sso.ts`)                                                                                          | `auth/src/engine/sso.test.ts`, `auth/src/engine.test.ts`                                                                         | Tested |
| 1.11 | S           | Replay an invite link                                                             | Single use, expiry, superseded on re-invite (`auth/src/invites.ts`)                                                                                                                                                     | `auth/src/invites.test.ts`                                                                                                       | Tested |
| 1.12 | S           | Open redirect through `return_to` after sign-in                                   | `safeReturnPath` accepts only same-origin paths (`app/src/routers/oauth-state.ts`)                                                                                                                                      | `app/src/routers/oauth-state.test.ts`                                                                                            | Tested |
| 1.13 | E           | A read-only shared account writes                                                 | `readOnlyWrites` on every path (`app/src/middleware/read-only-writes.ts`)                                                                                                                                               | `app/src/middleware/read-only-writes.test.ts`                                                                                    | Tested |
| 1.14 | D           | Credential stuffing, or flooding the API                                          | Engine rate limit (`auth/src/engine/rate-limit.ts`); per-IP buckets (`app/src/middleware/rate-limit.ts`) keyed by `trustProxy` (`app/src/middleware/client-ip.ts`)                                                      | `auth/src/engine-rate-limit.test.ts`, `app/src/middleware/rate-limit.test.ts`, `app/src/middleware/client-ip.test.ts`            | Partly |
| 1.15 | R           | Deny having approved a build                                                      | Verdicts attributed to a session user or a token's owner, refused when neither (`resolveReviewer`, `app/src/routers/helpers.ts`); newest row counts (ADR 0013)                                                          | `app/src/routers/build-reviews.integration.test.ts`                                                                              | Tested |
| 1.16 | I           | Learn that a private project exists                                               | One 404 for "no role" and "no such project" (`projectHidden`, `app/src/routers/helpers.ts`; `hiddenFrom`, `app/src/routers/published-access.ts`)                                                                        | `app/src/routers/project-visibility.integration.test.ts`                                                                         | Tested |

### TB2. Portal origin to uploaded content

| ID  | S/T/R/I/D/E | Abuse                                                                                  | Control                                                                                                                                                                                                                                                                                | Proof                                                                                                                                                                                                             | Status   |
| --- | ----------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 2.1 | E           | In `trusted` mode, uploaded script runs on the portal origin with the viewer's session | None by design: every uploader is trusted with every viewer's session (ADR 0051 decision 2, ADR 0010 amendment)                                                                                                                                                                        | Not applicable                                                                                                                                                                                                    | Accepted |
| 2.2 | E           | In `sandboxed` mode, an uploaded file is answered without the sandbox                  | `SANDBOX_CSP` from `sandboxHeaders`, the one place that decides (`app/src/routers/published-access.ts`), applied by `servePublishedFile` (`app/src/routers/published-files.ts`); `/_s/` included outside `trusted`, and refuses a portal session cookie there (`signedRefusesSession`) | `app/src/routers/published-access.test.ts`, `runner/src/sandbox-isolation.integration.test.ts`, `app/src/routers/signed-storybook.integration.test.ts`, `app/src/upload-abuse/served-headers.integration.test.ts` | Tested   |
| 2.3 | E           | In `subdomain` mode, a content host reaches portal routes or a portal cookie           | `hostDispatch` before every gate (`app/src/middleware/host-dispatch.ts`); content host serves one build only (`app/src/routers/content-host.ts`); `__Host-` portal cookie (`createShelfAuth({ hostSessionCookie: true })`)                                                             | `app/src/routers/subdomain-hosting.integration.test.ts`, `app/src/routers/subdomain-browser.integration.test.ts`                                                                                                  | Tested   |
| 2.4 | T           | A content host (same site as the portal) posts a write to the portal                   | `same-site` is not accepted by `sameSiteWrites` (`app/src/middleware/same-site-writes.ts`)                                                                                                                                                                                             | `app/src/routers/write-origin.integration.test.ts`                                                                                                                                                                | Tested   |
| 2.5 | I           | Build A's page reads build B's private files on a sibling content host                 | Grant cookie checked against the host's own build; `Cross-Origin-Resource-Policy: same-origin` on private answers (`resourcePolicyHeaders`)                                                                                                                                            | `app/src/routers/subdomain-hosting.integration.test.ts` ("refuses build A's cookie on build B's host")                                                                                                            | Tested   |
| 2.6 | E           | Stored XSS: story titles, names or `index.json` fields rendered in portal pages        | hono/jsx escapes text; pages read the catalog through `catalogOf` (`app/src/store.ts`), never raw HTML                                                                                                                                                                                 | `app/src/upload-abuse/stored-xss.integration.test.ts`                                                                                                                                                             | Tested   |
| 2.7 | E           | Uploaded service worker, or `Service-Worker-Allowed`, takes a wider scope              | The app's own worker is served by the app (`app/src/shell/service-worker-serve.ts`); published answers set no `Service-Worker-Allowed`                                                                                                                                                 | `app/src/upload-abuse/served-headers.integration.test.ts`                                                                                                                                                         | Tested   |
| 2.8 | E           | HTML or script served under a type the browser sniffs                                  | Type from the file extension (`app/src/routers/published-files.ts`); `nosniff` on every answer the app sends (`app/src/middleware/security-headers.ts`)                                                                                                                                | `app/src/upload-abuse/served-headers.integration.test.ts`, `app/src/middleware/security-headers.test.ts`                                                                                                          | Tested   |
| 2.9 | E           | A component preview frame reaches the portal                                           | Click-to-load frame with `sandbox="allow-scripts"`, never `allow-same-origin` (ADR 0051 decision 8)                                                                                                                                                                                    | `app/src/routers/component-catalog.integration.test.ts`                                                                                                                                                           | Tested   |

### TB3. Token routes

| ID   | S/T/R/I/D/E | Abuse                                                                        | Control                                                                                                                                                                                  | Proof                                                                                                                                                                                                               | Status   |
| ---- | ----------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 3.1  | S           | Forge or tamper with a token                                                 | HMAC-SHA-256 under a per-purpose key derived from the secret, compared in constant time before the payload is read (`core/src/utils/storybook-token.ts`)                                 | `core/src/utils/storybook-token.test.ts`, `core/src/utils/storybook-token-abuse.test.ts`, `app/src/upload-abuse/token-routes.integration.test.ts`                                                                   | Tested   |
| 3.2  | E           | Use one purpose on another's route (`capture`, `read`, `exchange`, `cookie`) | Purpose signed into the claims and into the key; each route verifies one purpose                                                                                                         | `core/src/utils/storybook-token-purposes.test.ts`, `app/src/routers/subdomain-hosting.integration.test.ts`, `core/src/utils/storybook-token-abuse.test.ts`, `app/src/upload-abuse/token-routes.integration.test.ts` | Tested   |
| 3.3  | E           | A grant for build A opens build B or another project                         | `publishedAccess` requires the project and the build to match the claims (`app/src/routers/published-access.ts`)                                                                         | `app/src/routers/published-access.test.ts`, `app/src/routers/signed-storybook.integration.test.ts`, `app/src/upload-abuse/token-routes.integration.test.ts`                                                         | Tested   |
| 3.4  | E           | A token claims a longer life than its purpose allows                         | Ceiling per purpose on sign and on verify (`PURPOSE_TTL`, `MAX_STORYBOOK_URL_TTL`)                                                                                                       | `core/src/utils/storybook-token.test.ts`, `core/src/utils/storybook-token-abuse.test.ts`, `app/src/upload-abuse/token-routes.integration.test.ts`                                                                   | Tested   |
| 3.5  | E           | A read grant survives a secret rotation                                      | `read`, `exchange` and `cookie` verify with the current secret only (`currentOnly`)                                                                                                      | `core/src/utils/storybook-token.test.ts`, `core/src/utils/storybook-token-abuse.test.ts`, `app/src/upload-abuse/token-routes.integration.test.ts`                                                                   | Tested   |
| 3.6  | I           | A token leaks through logs, `Referer` or a shared cache                      | `redactSecrets` knows every prefix (`common/src/redact/redact.ts`); `no-referrer`, `private, no-store`; only `signedCacheControl` may add freshness (`app/src/routers/capture-cache.ts`) | `common/src/redact/redact.test.ts`, `app/src/routers/capture-cache.test.ts`, `app/src/routers/signed-storybook-cache.integration.test.ts`, `app/src/upload-abuse/token-refusals.integration.test.ts`                | Tested   |
| 3.7  | I           | Refusals differ, so they tell a valid token from an invalid one              | One identical 404 for every refusal (`refuseToken`, `app/src/routers/published-files.ts`)                                                                                                | `app/src/upload-abuse/token-refusals.integration.test.ts` (status, headers, body and timing per route)                                                                                                              | Tested   |
| 3.8  | T           | Path traversal after the token                                               | `publishedRelativePath` (`app/src/routers/published-files.ts`)                                                                                                                           | `app/src/routers/dot-segment-urls.integration.test.ts`, `app/src/upload-abuse/token-routes.integration.test.ts`                                                                                                     | Tested   |
| 3.9  | D           | Brute force or flood the token routes                                        | One per-IP bucket for `/_s/`, `/_r/` and `/_x/`, counted before the token is read (`mountGuards`, `app/src/index.tsx`)                                                                   | `app/src/upload-abuse/token-refusals.integration.test.ts` (one bucket across the three routes, per IP)                                                                                                              | Tested   |
| 3.10 | I           | A capture URL copied out of a runner or a provider log opens the build       | Lifetime from the render budget, two to 24 hours (`storybookUrlTtl`); one build only; `/_s/` is a `testing` route (ADR 0007)                                                             | `core/src/utils/storybook-token.test.ts`                                                                                                                                                                            | Accepted |

### TB4. Upload to publish to serve

| ID  | S/T/R/I/D/E | Abuse                                                         | Control                                                                                                                                                                                  | Proof                                                                                                                         | Status |
| --- | ----------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| 4.1 | T           | Zip slip: `../`, absolute paths, drive letters                | `unsafePath` refuses anything that resolves outside the root (`core/src/publish/extract.ts`); `isUnsafeEntryName` for baseline imports (`core/src/utils/zip-read.ts`)                    | `core/src/publish/extract.test.ts`, `app/src/upload-abuse/archive.integration.test.ts`, `core/src/utils/zip-read.test.ts`     | Tested |
| 4.2 | D           | Zip bomb: entry count, expansion ratio, total size            | Entries and bytes counted while streaming, never from headers (`core/src/publish/extract.ts`, `core/src/publish/limits.ts`); `maxOutputLength` on inflate (`core/src/utils/zip-read.ts`) | `core/src/publish/extract.test.ts`, `app/src/upload-abuse/archive.integration.test.ts`                                        | Tested |
| 4.3 | T           | Symlink or hard-link entries point outside the root           | Every entry is written with `createWriteStream`, so a link entry becomes a regular file holding its target text (`core/src/publish/extract.ts`)                                          | `app/src/upload-abuse/archive.integration.test.ts`                                                                            | Tested |
| 4.4 | T           | Duplicate names, NUL or unicode tricks in entry names         | `isUnsafeEntryName` and duplicate refusal (`core/src/utils/zip-read.ts`); the same rules and duplicate refusal in the streaming extractor (`core/src/publish/entry-names.ts`)            | `core/src/utils/zip-read.test.ts`, `core/src/publish/entry-names.test.ts`, `app/src/upload-abuse/archive.integration.test.ts` | Tested |
| 4.5 | T           | Re-publish over an accepted build, or rewrite its manifest    | One atomic acceptance (`PublishCompleter.complete`, `publishVerdict`, `core/src/publish/complete.ts`)                                                                                    | `core/src/publish/complete.test.ts`, `app/src/routers/publish.integration.test.ts`                                            | Tested |
| 4.6 | E           | Upload into a project the token does not belong to            | Token bound to one project, `DEVELOPER_ROLES` (`app/src/routers/helpers.ts`, `app/src/routers/builds.handlers.ts`)                                                                       | `app/src/routers/token-roles.test.ts`                                                                                         | Partly |
| 4.7 | D           | Fill storage                                                  | Publish caps; storage errors answered, not crashed (`app/src/routers/upload-storage-errors.ts`); retention (ADR 0039)                                                                    | `app/src/routers/upload-storage-errors.test.ts`, `app/src/routers/upload-storage-full.integration.test.ts`                    | Partly |
| 4.8 | T           | A storage key escapes the build's prefix on the local adapter | `isPathSafe` and `isBlockedTarget` (`core/src/utils/path-security.ts`)                                                                                                                   | `core/src/utils/paths.test.ts`                                                                                                | Tested |

### TB5. Capture runner to Storybook

| ID  | S/T/R/I/D/E | Abuse                                                                           | Control                                                                                                                                   | Proof                                      | Status |
| --- | ----------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------ |
| 5.1 | I           | One story leaves state (cookies, storage, workers) for the next                 | A browser context per page; `clearBrowserState` and `clearCookies` between stories, page dropped when reset fails (`runner/src/pages.ts`) | `runner/src/pages.test.ts`                 | Tested |
| 5.2 | D           | A story hangs or loops                                                          | Render budget and slices; job lease renewed by `keepJobLease`, expiry redelivers (ADR 0040)                                               | `runner/src/capture-retry.test.ts`         | Partly |
| 5.3 | I           | What the capture browser can reach on the network while running uploaded script | Assigned to C4 to characterise                                                                                                            | None that attacks it                       | C4     |
| 5.4 | I           | A remote browser provider learns endpoints, headers or leases                   | `scrubConnection`, never logged; `connectLeased` and `shutdownRemote` release a lease once (`runner/src/remote/remote-browser.ts`)        | `runner/src/remote/remote-browser.test.ts` | Tested |
| 5.5 | S           | A `reach: "url"` remote browser is sent to a host the request named             | `/_s/` URLs only from a confirmed public origin (`createPublicOriginResolver`, `core/src/utils/public-origin.ts`; `storybookBase`)        | `core/src/utils/public-origin.test.ts`     | Tested |
| 5.6 | E           | Browser code leaks into core and runs where the server holds secrets            | Ratchet: core may not import `playwright-core`, `launch` or `connect` (`core/src/no-browser-code.test.ts`)                                | `core/src/no-browser-code.test.ts`         | Tested |

### TB6. Server to outbound HTTP

| ID  | S/T/R/I/D/E | Abuse                                                                                                | Control                                                                                                                                                                                                                                                                                                                                                                                                    | Proof                                                                                                                                                                                                                  | Status |
| --- | ----------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 6.1 | E           | SSRF through a project-set URL: webhook, Slack or Teams, GitLab host, GitHub API base, push endpoint | `guardedFetch` for `destination: "project"`: https only, every resolved address public, the checked address pinned, each redirect re-checked (`common/src/http/outbound.ts`, `common/src/http/outbound-fetch.ts`, `common/src/http/http.ts`); checked again at save (`destinationProblem`, `core/src/models/notification-channel.ts`); every request to a project-set host names the destination (ratchet) | `common/src/http/outbound.test.ts`, `common/src/http/outbound-hosts.test.ts`, `core/src/models/notification-channel.test.ts`, `core/src/project-destinations.test.ts`, `core/src/integrations/git/github-ghes.test.ts` | Partly |
| 6.2 | I           | A redirect carries the first host's credentials to another origin                                    | `withoutCredentials` keeps an allowlist of headers across origins (`common/src/http/outbound-fetch.ts`)                                                                                                                                                                                                                                                                                                    | `common/src/http/outbound.test.ts` ("drops credential headers on a cross-origin redirect")                                                                                                                             | Tested |
| 6.3 | S           | Links in a notification point at a host the attacker named in `Host`                                 | Absolute links only from a confirmed origin; no origin, no notification (`notificationOrigin`, `core/src/utils/public-origin.ts`)                                                                                                                                                                                                                                                                          | `app/src/routers/webhook-without-origin.integration.test.ts`, `core/src/utils/public-origin.test.ts`                                                                                                                   | Tested |
| 6.4 | I           | Trace ids leak to a third party                                                                      | No `traceparent` for `destination: "project"` (`common/src/http/http.ts`)                                                                                                                                                                                                                                                                                                                                  | `common/src/http/http.test.ts`                                                                                                                                                                                         | Tested |
| 6.5 | D           | A compromised receiver stalls delivery or returns a huge body                                        | Request timeout; error body capped at `MAX_BODY_SNIPPET` (`common/src/http/http.ts`); `notify` queue retries apart from capture (ADR 0040)                                                                                                                                                                                                                                                                 | `common/src/http/http.test.ts`                                                                                                                                                                                         | Partly |
| 6.6 | S           | A receiver cannot tell a forged webhook from a real one                                              | HMAC of the exact body in `X-StoryShelf-Signature` (`core/src/adapters/webhook-events.ts`)                                                                                                                                                                                                                                                                                                                 | `core/src/adapters/webhook-events.test.ts`                                                                                                                                                                             | Tested |

Operator-set destinations (the email HTTP endpoint, the AI provider, a GitHub App connection, Figma) are
configuration from a trusted actor and do not pass through the project guard by design.

### TB7. MCP to API

| ID  | S/T/R/I/D/E | Abuse                                                     | Control                                                                                                                            | Proof                           | Status   |
| --- | ----------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | -------- |
| 7.1 | S           | A web page drives a local MCP HTTP server (DNS rebinding) | Listens on `127.0.0.1` by default; refuses a browser `Origin` not in `allowedOrigins`; requires a bearer token (`mcp/src/http.ts`) | `mcp/src/http.test.ts`          | Tested   |
| 7.2 | E           | An MCP client gets more than its token's role             | The token is forwarded per client to `/api/v1`, which decides; MCP holds no credential of its own                                  | `mcp/src/isolation.test.ts`     | Tested   |
| 7.3 | I           | Testing tools offered when the server has no `testing`    | `routeClass: "testing"` tools hidden unless health reports `testing: true` (`mcp/src/capabilities.ts`)                             | `mcp/src/route-classes.test.ts` | Tested   |
| 7.4 | T           | Text in comments or story names steers an agent           | MCP exposes comments, never verdicts (ADR 0017); the agent's host must treat tool output as data                                   | Not applicable                  | Accepted |

### TB8. Data at rest, logs and traces

| ID  | S/T/R/I/D/E | Abuse                                                      | Control                                                                                                                                                                                                   | Proof                                                                                                       | Status |
| --- | ----------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| 8.1 | I           | A database dump yields usable credentials                  | AES-256-GCM for channel, webhook and connection secrets (`core/src/utils/encrypt.ts`); tokens stored as SHA-256 (`core/src/models/token.ts`); API answers say `hasSecret`, never the value                | `core/src/utils/encrypt.test.ts`, `core/src/models/git-connection.test.ts`, `core/src/models/token.test.ts` | Tested |
| 8.2 | I           | Secrets or tokens reach logs, error answers or traces      | `redactSecrets`, `redactUrlForLog`, `sanitizeErrorText` (`common/src/redact/redact.ts`); `spanException` records a redacted copy (`common/src/tracing/tracing.ts`); `HttpError` traced as `HTTP <status>` | `common/src/redact/redact.test.ts`, `common/src/tracing/tracing.test.ts`                                    | C4     |
| 8.3 | I           | Rotation leaves old keys working, or locks credentials out | `previousSecret` decrypts only and verifies only capture tokens (`app/src/credential-keys.ts`, `core/src/utils/storybook-token.ts`)                                                                       | `core/src/utils/encrypt.test.ts`, `core/src/utils/storybook-token.test.ts`                                  | Tested |
| 8.4 | T           | SQL injection through a filter or search                   | Parameterised queries through the dialect adapters (`db`); `LIKE` patterns escaped (`auth/src/db-where.ts`)                                                                                               | `auth/src/db-bridge.test.ts` ("matches LIKE metacharacters literally")                                      | Partly |
| 8.5 | T           | Baselines changed or deleted outside a fenced lifecycle    | `buildReferenceLifecycle`; tombstone before storage delete (ADR 0039)                                                                                                                                     | `app/src/routers/admin-retention.integration.test.ts`                                                       | Tested |

## 6. Trust assumptions and accepted risks

- **`trusted` hosting is the default** (ADR 0051 decision 2). Anyone who can upload can act as anyone
  who views a Storybook, site admins included. An instance with uploaders it does not trust with every
  viewer's session must run `sandboxed` or `subdomain`. The website's security guide says so
  (`apps/website/src/content/docs/guides/security.md`).
- **No auth adapter means no access control** (ADR 0008, `assertRole` in
  `packages/app/src/routers/helpers.ts`). It is a development mode, and every route is open.
- **`SHELF_ADMIN_TOKEN` is root.** It is meant for bootstrap. Operators should remove it once a site
  admin exists.
- **Remote browser providers are trusted with the builds they render**, for the life of the capture
  token (3.10).
- **The operator's proxy is trusted** only as far as `trustProxy` says (`packages/app/src/middleware/client-ip.ts`).
  Unset, forwarded headers are ignored when a socket peer is known.

## 7. Hardening gaps

No exploit path is known for these. They may be fixed in the open.

| ID  | Gap                                                                                                                                                                                                                                                                                                                 | Where                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| G1  | The 32-character minimum on `SHELF_SECRET` applies only when sign-in is on. Without auth, any non-empty secret is accepted, and it still keys signed URLs and credential encryption.                                                                                                                                | `packages/auth/src/engine/secret.ts`, `packages/core/src/config.ts`         |
| G2  | `SHELF_ADMIN_TOKEN` has no minimum length.                                                                                                                                                                                                                                                                          | `packages/core/src/config.ts`                                               |
| G3  | The CSRF token MAC is a truncated SHA-256 of `secret:session:timestamp` rather than an HMAC, and the AES key is a bare SHA-256 of the secret. Both are sound with a long random secret; an HMAC and a KDF would not depend on that.                                                                                 | `packages/app/src/middleware/csrf.ts`, `packages/core/src/utils/encrypt.ts` |
| G4  | Rate limits are counted per process, so N replicas allow N times the floor.                                                                                                                                                                                                                                         | `packages/app/src/middleware/rate-limit.ts`                                 |
| G5  | Tokens without an owner (rows from before token binding) act as `viewer`.                                                                                                                                                                                                                                           | `tokenProjectRole`, `packages/app/src/routers/helpers.ts`                   |
| G6  | The local capture browser is launched with Playwright's defaults, which turn off Chromium's own sandbox, in the server's process tree. A renderer exploit in uploaded script would run next to `SHELF_SECRET` and the database credentials. Forked capture or a remote browser moves rendering out of that process. | `packages/runner/src/launch.ts`                                             |
| G7  | `SECURITY.md` says rotating `SHELF_SECRET` makes encrypted rows unreadable; `SHELF_SECRET_PREVIOUS` now decrypts them during a rotation.                                                                                                                                                                            | `SECURITY.md`, `packages/app/src/credential-keys.ts`                        |

## 8. Ranked test plan for C1 to C4

Ranked by who can attack and how much one success yields. A3 (anyone with a CI token) is the most
numerous actor and reaches the most boundaries, so the tracks that face uploaded content go first.
Each attack becomes a permanent test that asserts the refusal, through `createShelfApp` with the test
adapters, never against a live deployment.

1. **C1, uploaded content (#1653).** First, because it is the widest credential and the largest gain.
   In order:
   1. For each `storybookHosting` mode (`trusted`, `sandboxed`, `subdomain`; the issue says "both", it
      is three) and each route family in `PublishedFamily`, open an uploaded HTML file as a signed-in
      viewer's top-level navigation and as a frame, and assert what the mode promises: the sandbox
      header, the origin it runs on, and whether the session cookie reaches it (2.1, 2.2, 2.3).
      Generate the families from `PublishedFamily`, so a new one fails until it is listed.
   2. Stored XSS from every catalog field into portal pages (2.6).
   3. Service workers and `Service-Worker-Allowed` from uploaded content (2.7).
   4. Archive attacks the issue lists, with symlink, hard-link and duplicate-name entries against the
      streaming extractor, not only the baseline-import reader (4.3, 4.4).
   5. Content type and `nosniff` on every family (2.8).
2. **C4, SSRF, gates and secret leakage (#1656).** Second, because SSRF from a server holding the
   secret is the shortest path to the assets in section 2. In order:
   1. **New:** the capture browser as an outbound client. Assert what a story running in the local
      runner can and cannot reach: loopback, RFC 1918, link-local and metadata addresses, framed and
      fetched (5.3).
   2. A ratchet over every outbound call site: each request to a project-set host (webhook, chat, git
      provider base URL, push endpoint) goes through `destination: "project"`. Make it a source scan
      like `no-browser-code.test.ts`, so a new provider cannot skip it (6.1).
   3. The address and redirect cases the issue lists (6.1, 6.2).
   4. Sentinel values for every secret in section 2 through logs, error answers, traces and API
      output (8.2).
   5. Route-class gates and MCP hiding (7.3).
3. **C3, authentication, authorization and the cookie boundary (#1655).** Third: the controls are
   centralised (`resolveAuthorizedProject`, `sameSiteWrites`) and already tested, so the work is
   breadth. In order: the IDOR table generated from `api-routes.ts` and `page-routes.ts` (1.3), role
   escalation per route (1.4), session fixation and rotation (1.2), the admin token (1.6), then the
   cookie and `Origin` matrix (1.7 to 1.9). **New:** the response headers of portal pages, whatever
   the hosting mode, asserted as a table so a page that drops one fails.
4. **C2, signed URLs and read grants (#1654).** Last: `storybook-token.ts` is small, single-owner and
   already the best-tested module here. Keep the issue's list, and add the refusal identity of
   headers and timing (3.7) and the shared rate-limit bucket across `/_s/`, `/_r/` and `/_x/` (3.9).

Reshaped from #1650: C1 covers three hosting modes instead of two and every route family; C4 gains the
capture browser as an outbound client and a call-site ratchet; C3 gains the portal page headers; C2
moves from second to last.

## 9. Out of scope

As in [`SECURITY.md`](../../SECURITY.md):

- Vulnerabilities in third-party dependencies with no StoryShelf-specific exploit path. The weekly audit
  (`.github/workflows/audit.yml`) and `scripts/audit-exceptions.json` track those.
- Findings that need an already-compromised site admin or operator: they can set the secret, the admin
  token, storage credentials, outbound allowlists and the hosting mode.
- Denial of service by sheer volume. Per-IP floors (1.14, 3.9) are abuse floors, not a defence.

Also out of scope here:

- The `trusted` hosting mode's accepted risk (2.1): a test proves the mode behaves as documented, not
  that it is safe for untrusted uploaders.
- The customer's own Storybook and CI pipeline, and the fixtures under `fixtures/`, which stand in
  for them.
- The website (`apps/website`): static, no credentials, no user input.
- The Fly demo (`apps/fly-app`) as a deployment: no test in this epic may target it or any other live
  instance.
