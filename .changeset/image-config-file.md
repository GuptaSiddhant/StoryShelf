---
"@storyshelf/app": minor
"@storyshelf/core": minor
"@storyshelf/common": minor
---

Breaking: the Docker image reads storyshelf.server.jsonc; run `storyshelf-server config migrate`

The stock image (`ghcr.io/guptasiddhant/storyshelf`, and its `-hosting` variant) now takes every
non-secret setting from `storyshelf.server.jsonc` (ADR 0056): mount it at
`/app/config/storyshelf.server.jsonc`, or pass `SHELF_SERVER_CONFIG` (its path) or
`SHELF_SERVER_CONFIG_JSON` (its content). The environment keeps only the secrets (`SHELF_SECRET`,
`SHELF_ADMIN_PASSWORD`, `SHELF_SMTP_PASS`, …), the platform's values (`PORT`, `DATABASE_URL`,
`AWS_*`, …), the file's location and the break-glass switches.

**Upgrade:** before you pull this image, run `storyshelf-server config migrate` with your current
environment. It prints the equivalent file and names the secret variables that stay (names only,
never values). Put the file in place, keep the secret variables it names, and unset the moved
variables it lists under "Unset these variables".

- Every other server `SHELF_*` name (83 of them, from `SHELF_DATA_DIR` to `SHELF_SMTP_HOST`) now
  refuses to boot the image, naming the key it moved to, and `SHELF_ALLOW_OLD_NAMES=1` does not
  apply to them (`REMOVED_SETTINGS`, `refuseRemovedSettings`).
- The image no longer bakes `SHELF_DATA_DIR=/data` (`/data` is the code default) or
  `SHELF_CAPTURE=off`: the `-hosting` variant bakes `capture.enabled: false` in its own file, and
  keeps capture off when your file replaces it.
- The database and storage are chosen by `database.kind` and `storage.kind` (inferred from
  `DATABASE_URL` and Fly's `BUCKET_NAME` when unset), remote browsers by a `remoteBrowsers` entry.
- The image can now serve Storybooks on subdomains:
  `storybookHosting: { mode: "subdomain", baseDomain }` (ADR 0051).
- `storyshelf-server serve` reads `shutdownGraceSeconds` from the file.

The Fly demo, the dev server and `create-storyshelf` projects still read their variables until
their own cut-over.
