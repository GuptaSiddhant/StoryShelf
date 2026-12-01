---
"@storyshelf/db": patch
---

Changed: SQLite adapter prepares each statement once per connection

The SQLite adapter kept no prepared statements, so every execution prepared its SQL again. It now
keeps a bounded cache per connection, keyed by SQL text, cleared after migrations. On a build of
4,450 snapshots the review page's server time fell from about 698 ms to 572 ms.

Schema: none
