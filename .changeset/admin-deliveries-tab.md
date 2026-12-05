---
"@storyshelf/app": minor
"@storyshelf/core": minor
---

Added: System → Deliveries tab lists failed notifications across projects

A site admin sees the deliveries that failed in the last 7 days in one table, newest first: `notify` jobs that ran out of retries (chat, email, push) and failed webhook and git-link sends from the delivery log. Each row shows the kind, project, target host only, when, attempts or HTTP status, and the redacted error; the top 10 show, with a paged list of all. The Integrations card moves here from Server, and the Overview gains a Deliveries tile counting the last 24 hours. The tab only reports; it never sends again.

Schema: none (reads `capture_jobs` and `delivery_log`; the existing `delivery_log_created_idx` serves the cross-project query)
