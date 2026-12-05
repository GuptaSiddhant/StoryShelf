---
"@storyshelf/core": patch
---

Fixed: the delivery log lists attempts that ended in the same millisecond in the order they happened

A refusal and its retry can end in the same millisecond. The log sorted only by `created_at`, so their order was up to the database. It now sorts by the row's id, a monotonic ULID, so the newest attempt comes first.
