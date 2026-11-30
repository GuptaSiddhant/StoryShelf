---
"@storyshelf/db": patch
---

Fixed: SQLite boot no longer re-checks every baseline that is already pinned

Preparing baseline references at boot visited each baseline with several statements, so boot grew
linearly with history (6.7 s at 50,000 baselines). One statement now names the baselines that are
provably prepared (source build available in the same project, its pin present, no other pin), and
only the rest take the per-baseline path, so every integrity check is unchanged. At 50,000
baselines the step takes about 137 ms. PostgreSQL and MySQL are unchanged.

Schema: none
