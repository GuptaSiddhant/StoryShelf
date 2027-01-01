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

Internal: baselines can keep the image an environment migration replaces (#327).

Groundwork for ADR 0038. `baselines` gains a slot for one previous image with its fingerprint, source and migration time. The swap is part of the fenced baseline write, and the screenshot sweep keeps an image the slot holds. Capture does not fill the slot yet; that ships one release later, so rolling back one release stays safe.

`storyshelf-server check-storage` and the `/api/v1/admin/check-storage` endpoint also report missing previous images (`missingPreviousImages`).

Schema: expand, five nullable columns on `baselines`: `previous_screenshot_path`, `previous_fingerprint`, `previous_snapshot_id`, `previous_source_build_id`, `environment_migrated_at`. No backfill; rolling upgrades from the previous minor keep working.
