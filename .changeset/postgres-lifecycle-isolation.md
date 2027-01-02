---
"@storyshelf/db": patch
---

Fixed: retention on Postgres is safe when the server's default isolation is not READ COMMITTED (#1229).

On a server, database or role with `default_transaction_isolation` set to `repeatable read`, a purge
that waited for a baseline promotion could delete the build the promotion had just pinned. Every
retention transaction now sets READ COMMITTED itself. With postgres.js that is one more statement per
transaction.
