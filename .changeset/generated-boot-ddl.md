---
"@storyshelf/db": patch
---

Fixed: an old MySQL database without `snapshots.browser` can be upgraded again (#1228).

The DDL created `snapshots_project_story_mode_idx` before the migration added the `browser` column it
uses, so the boot stopped with "Key column 'browser' doesn't exist in table". The index is now created
after the column.

The tables each dialect creates are now generated from one definition in `@storyshelf/core/db`
(ADR 0041) instead of written by hand. New and upgraded databases get the same schema as before.

Schema: no step to take; the DDL is generated now, and tables, columns, keys and indexes are unchanged
