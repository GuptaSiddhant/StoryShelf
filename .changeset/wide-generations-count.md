---
"@storyshelf/db": patch
---

Internal: Postgres stores the baseline reference generation as BIGINT, as MySQL does (#1227).

Schema: expand step (ADR 0053), Postgres only: `build_reference_generations.generation` widens from
INTEGER to BIGINT on the first boot. It rewrites that table and its primary key under an exclusive
lock, so baseline writes wait meanwhile. The table holds one small row per baseline owner, so this
is short even with many rows. No backfill. The previous release runs unchanged on the new column.
