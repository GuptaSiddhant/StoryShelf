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

Changed: an environment migration is reported as one, with a comparison, not as unchanged (#327).

When the capture environment changes (a new browser, fonts or host), a default-branch build still moves its baselines without review. It now also compares the new screenshot with the previous one and records the difference, which never holds the build back. If the images cannot be compared, the snapshot says so.

- The review page, filmstrip, library and component pages label these snapshots "Environment migrated" instead of "Unchanged". The build notice counts them, sorts them by outcome and links the largest differences.
- The builds list and build details count migrations apart from approved snapshots, and site admins see which projects migrated in the last 14 days. All counts cover captured snapshots only.
- A git status of such a build says "Review closed: N environment migrations" instead of "no visual changes".
- API: the snapshot status is still `unchanged`; `envChange.migration.compared` says whether the diff fields hold a real result, and they are null when it is false. MCP's `list_snapshots` returns `environmentMigrated`.

The previous image is not kept beyond its source build yet.
