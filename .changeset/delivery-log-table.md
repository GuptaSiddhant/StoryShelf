---
"@storyshelf/app": minor
"@storyshelf/core": minor
"@storyshelf/db": minor
---

Added: a delivery log records every webhook and git-link send, pruned after 30 days

Each send attempt to a project webhook or git link appends one `delivery_log` row: when, the event,
the outcome, the receiver's HTTP status and a redacted error. A row never holds a body, a header, a
token or a URL beyond its origin, and a write that fails is logged and never fails or delays the
send. The retention sweep deletes rows older than 30 days in batches. `DeliveryLogModel.deliveriesFor`
and `summaryFor` read it for the project tabs and the admin Deliveries tab that follow.

Schema: expand step. New table `delivery_log` (nullable `http_status` and `error`; indexes on
`(project_id, target_kind, target_id, created_at)` and `created_at`) in SQLite, PostgreSQL and MySQL.
