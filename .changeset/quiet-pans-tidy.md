---
"@storyshelf/app": patch
"@storyshelf/core": patch
"storyshelf": patch
---

Internal: remove unused helpers and references to queues that no longer exist

No behaviour change: unused internal functions are gone from the app and the CLI, and the capture
queue's documentation comments describe the database queue only.
