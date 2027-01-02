---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Fixed: retrying a captured build, or recovering one whose worker died, no longer fails it

A second capture of a build that runs in one piece (the default) met the snapshots of the first and
failed on the database's unique index. The new capture now replaces them, as a sharded one already
did. Baselines keep their image, source build and version. Comments on a replaced snapshot move to its
story; a sharded retry used to delete them. Cached insights of the replaced result are removed.
