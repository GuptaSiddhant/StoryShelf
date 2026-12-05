---
"@storyshelf/app": minor
"@storyshelf/core": minor
---

Added: System → Jobs tab shows queue health across projects

A site admin sees, per queue (main and notify), the queued and running counts, the oldest queued job's age, leases that expired and jobs that ran out of retries in the last 24 hours, plus the latest jobs that ran out of retries with a redacted error. The Overview gains a Jobs tile.

Schema: none
