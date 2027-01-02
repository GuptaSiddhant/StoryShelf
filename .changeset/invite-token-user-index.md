---
"@storyshelf/db": patch
---

Changed: Postgres and MySQL index `user_invite_tokens.user_id`, as SQLite already does (#1226).

The index is created on the next boot, for a new database and an existing one. The previous release
runs unchanged with it.

Schema: expand step, the non-unique index `user_invite_tokens_user_id_idx` on Postgres and MySQL
