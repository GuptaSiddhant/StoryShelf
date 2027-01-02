---
"@storyshelf/db": patch
"@storyshelf/core": patch
---

Internal: SQLite runs the same retention lifecycle code as Postgres and MySQL (#1229).

The operations come from `packages/db/src/lifecycle/`; SQLite keeps its write lock, its preparation
plan and its content statements. Releasing a build's content is now one statement instead of one per
file. A fenced change of several owners that is both stale and names an unavailable build now fails as
stale on SQLite too, as it already did on Postgres and MySQL; nothing in StoryShelf makes such a change.
