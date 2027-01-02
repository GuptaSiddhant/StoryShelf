---
"@storyshelf/db": patch
---

Fixed: on Postgres, two cleaners deleting one build no longer both take the same step (#1229).

A cleaner that waited for the build's row lock read the recorded steps from before its wait, so it
repeated the step the other one had just committed. The writes were idempotent, so nothing was lost.
It now locks the build, then reads the steps, as the MySQL adapter does: one more statement per step.
