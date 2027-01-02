---
"@storyshelf/core": patch
---

Fixed: a capture that succeeds on a later attempt no longer leaves its build failed

The first failing attempt of a capture that runs in one piece marked the build `failed`, and a later
attempt could not move it on. Only the last attempt fails the build now, as for a sharded capture, and
its status and notifications are sent once.
