---
"@storyshelf/db": patch
---

Internal: the retention lifecycle is written once for Postgres and MySQL, over a `Dialect` interface (#1229).

`packages/db/src/lifecycle/` holds the operations; each dialect keeps its fence, its row locks, its
transaction and its retries. SQLite follows.
