---
"@storyshelf/affected": patch
"@storyshelf/ai": patch
"@storyshelf/app": patch
"@storyshelf/auth": patch
"@storyshelf/common": patch
"@storyshelf/core": patch
"@storyshelf/db": patch
"@storyshelf/mcp": patch
"@storyshelf/observability": patch
"@storyshelf/runner": patch
"@storyshelf/storage": patch
"@storyshelf/storybook-addon": patch
"create-storyshelf": patch
"storyshelf": patch
---

Added: a project can block the check when a branch and its baseline use different environments (#328).

A feature-branch snapshot can be compared with a baseline from another browser version, font set or host. By default that stays a warning, and it is now named everywhere: the git status, the pull request comment, the build page ("Environment mismatch", before "Capture environment changed") and `environmentMismatch` in MCP's `list_snapshots`.

- **Settings → Capture & tests → Environment mismatch**, or `strictEnvironment` on `PATCH /api/v1/projects/:slug` (project admins, off by default), fails the `testing` check on a known mismatch, even when pixels did not change or the changes are approved. Saving it updates the check of each feature branch's newest build.
- Default-branch builds are never blocked, and a component of the environment that was not measured is unknown, not a mismatch. The build's own status does not change, so `storyshelf upload --wait` still exits 0 for an approved build.
- Re-diff now also compares the environments again. A mismatch used to stay on the snapshot after the default branch had moved to the new environment.

Schema: expand, `projects.strict_environment`, boolean, not null, constant default false. No backfill; rolling upgrades from the previous minor keep working.
