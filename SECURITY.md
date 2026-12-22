# Security Policy

## Supported versions

StoryShelf is pre-1.0. Security fixes land on the latest released version (all workspace packages share one version). Please upgrade before reporting an issue you found on an older release.

## Reporting a vulnerability

**Do not open a public issue.** Report privately through GitHub:

<https://github.com/GuptaSiddhant/StoryShelf/security/advisories/new>

Include affected package(s) and version, reproduction steps or a proof of concept, and the impact you expect.

## What to expect

- Acknowledgement within 5 business days.
- An assessment and a fix or mitigation plan, shared with you in the private advisory.
- A coordinated disclosure window of **90 days** from the report (sooner once a fix ships). We credit reporters in the advisory unless you prefer otherwise.

## Scope

In scope: the `@storyshelf/*` packages, the `storyshelf` CLI, the server scaffolds it generates, and the project's published Docker image and Terraform modules under `deploy/terraform/`.

Areas of particular interest:

- **`SHELF_SECRET` handling.** The server `SHELF_SECRET` signs sessions and is the key material for AES-256-GCM encryption of webhook secrets and git-provider tokens at rest. Any leak, weak derivation, or way to bypass it is in scope. The server refuses to start with one shorter than 32 characters, and applies the same minimum to `SHELF_ADMIN_TOKEN`. Rotate it deliberately: to rotate, set the new value in `SHELF_SECRET` and the old one in `SHELF_SECRET_PREVIOUS` (a fallback, so encrypted rows stay readable; it also still verifies `capture` Storybook links, so only removing it from every running instance revokes the old secret), restart, re-encrypt the stored credentials under **System → Server** (or set `SHELF_SECRET_MIGRATE=true`), then remove `SHELF_SECRET_PREVIOUS`. Changing `SHELF_SECRET` without the old value makes those rows unreadable, and any rotation signs everyone out. See [Rotating the server secret](apps/website/src/content/docs/guides/deployment/secret-rotation.md).
- Authentication and authorization: roles, API tokens, `SHELF_ADMIN_TOKEN`, OIDC/SAML/passkey flows.
- Upload and static serving of Storybook builds, including path traversal and stored XSS in published Storybooks.
- Server-side request forgery through webhooks or git-provider integrations.

The threat model behind this scope, with each control and where it lives, is [`docs/security/threat-model.md`](docs/security/threat-model.md).

Out of scope: vulnerabilities in third-party dependencies with no StoryShelf-specific exploit path (report those upstream), findings that need an already-compromised admin account, and denial of service by sheer volume.

## Known advisories

Dependency advisories that remain open on `main`, with the reason each is not reachable. The advisory text was not retrievable when this was written, so each entry rests on how the package is used, not on the advisory's description; recheck it against the advisory when upgrading.

The weekly audit (`.github/workflows/audit.yml`, #47) compares the live advisories with the tracked exceptions in `scripts/audit-exceptions.json`. Every entry in that file is one advisory on one target (`workspace`, `storybook-8`, `storybook-10`, `storybook-11`) with a `reviewBy` date and the issue it is tracked on (#335), and must be listed in the table below. The run fails on an advisory that is not an exception and on an exception past its `reviewBy` date, so a date is a deadline for the owner to re-review the entry, not an acceptance. Only the owner adds an entry or moves a date. Nothing is ignored by severity. Note that `nub audit` reads only the root importer, so it cannot stand in for the workspace audit; the workflow audits all of `nub.lock`. See `docs/testing.md`, "Dependency audit".

| Advisory                                                                                                                                                                                          | Where                                                                                                                                                                                                                                 | Why it is not reachable                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uuid` 9 ([GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq))                                                                                                               | Root lockfile: `@google-cloud/storage` 7 (`@storyshelf/storage/gcs`) via `gaxios` 6 and `teeny-request` 9. Also `fixtures/storybook-8` via `@storybook/addon-actions`.                                                                | The only calls are `uuid.v4()` with no arguments (a multipart boundary in `gaxios` and `teeny-request`; random ids in the addon). No caller passes a buffer or a name or namespace. `@google-cloud/storage` 8+ drops `uuid` but deprecates `keyFilename` and `credentials`; moving to `GoogleAuth` needs `google-auth-library` as a new direct dependency of the adapter, so the upgrade is a separate task. Fixture code only runs at Storybook build time, and the uploaded output is static files. |
| `glob` 10.5.0 ([GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4)), `minimatch` 10.2.6 ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249))           | `fixtures/storybook-10` via `@storybook/react-vite` 10.6 → `@joshwooding/vite-plugin-react-docgen-typescript` 0.7 (`minimatch` only); also `fixtures/storybook-8` (`glob` 10.5.0, `minimatch` 9.0.9) via `@storybook/react-vite` 8.6 and the same plugin | Pulled in by Storybook's docgen plugin at Storybook build time on a developer or CI machine, globbing the fixture's own source files with no caller-supplied pattern or abort signal; the uploaded output is static files. The patches need `glob` 14 and `minimatch` 11, which the plugin's 0.9 line has (it drops `glob`), but Storybook 10.6.8 still requires `^0.7.0` (and 8.6 and 9 older lines). Owner chose to track rather than force the plugin outside Storybook's range (24 Nov 2026).     |
| `minimatch` 10.2.6 ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249))                                                                                                     | Workspace lockfile, via `apps/website` → `typedoc` 0.28.20 (`minimatch ^10.2.5`)                                                                                                                                                      | Website build tooling only: never published or shipped, and it globs the repository's own sources with no caller-supplied pattern. No patched 10.x exists; forcing `minimatch` 11 breaks typedoc (it calls `matchOne`, which 11 removed). Lift when a typedoc release supports `minimatch` 11. Owner chose to track it (25 Nov 2026).                                                                                                                                                                 |
| `glob` 13.0.7 ([GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c)), `minimatch` 10.2.6 and 9.0.9 ([GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4)) | `glob`: `fixtures/storybook-10`. `minimatch`: `fixtures/storybook-10` and `fixtures/storybook-8`, by the same docgen plugin path as the rows above; also the workspace lockfile via `apps/website` → `typedoc` 0.28.20                | The same build-time-only paths as the two rows above: Storybook's docgen plugin globbing a fixture's own sources, and typedoc globbing the repository's own sources for the website. Neither is published or shipped, and neither passes a caller-supplied pattern or `ignore` list. The fixes need `glob` 14.0.6 and `minimatch` 11.0.8, majors that the plugin's Storybook-pinned 0.7 line and typedoc 0.28 do not accept. Owner chose to track them (2 Dec 2026).                                  |

Fixed by upgrading (#335): `basic-ftp`, `extract-zip` and `zod` 3 left the root lockfile with `puppeteer-core` 25, whose browser downloader no longer depends on them.
