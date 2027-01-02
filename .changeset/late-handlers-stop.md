---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Fixed: a worker that lost its job no longer changes the build another worker is running (#1192).

When a worker stalled past its lease and another one took the job, the first could still set the
build's status, clear or store snapshots, finish a shard, delete the uploaded zip or record a delivery. Each of
these is now refused once a later attempt holds the job, and the first worker stops with one log
line. Calls to a git host, file deletes and inserts are checked right before they are made, so a short
window remains for them.

A worker that dies while it settles a job no longer leaves the job stuck: another worker picks it up,
also on databases without transactions. A redelivered publish job whose files were already published
and whose zip is gone now succeeds.
