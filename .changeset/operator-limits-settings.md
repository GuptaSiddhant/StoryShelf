---
"@storyshelf/core": minor
"@storyshelf/app": minor
---

Added: SHELF_* settings for retention, upload limits and default viewports

`storyshelf-server` now reads `SHELF_PURGE_TTL_DAYS`, `SHELF_BRANCH_TTL_DAYS`, `SHELF_INSIGHTS_TTL_DAYS`, `SHELF_AI_USAGE_TTL_DAYS` and `SHELF_EXPIRED_AUTH_TTL_DAYS` (a day count, or `off` to keep rows, except the purge), `SHELF_MAX_UPLOAD_BYTES` and `SHELF_MAX_UNZIPPED_BYTES` (bytes, or `500MB`/`2GiB`), `SHELF_MAX_ZIP_ENTRIES`, `SHELF_SUPERSEDE_ON_CREATE`, `SHELF_CAPTURE_ASSET_CACHE_SECONDS` and `SHELF_DEFAULT_VIEWPORTS` (`desktop:1280x800,mobile:375x667`) into the matching `ShelfConfig` option, so the Docker image, the Fly app and scaffolded servers can tune them without code. An option set in code wins; a bad value refuses startup, naming the setting and never its value. The Terraform modules take them through the optional `operator_settings` input. `@storyshelf/core/config` exports `resolveOperatorConfig` and the `OPERATOR_SETTINGS` registry.

Schema: none
