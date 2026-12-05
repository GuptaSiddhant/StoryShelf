---
"@storyshelf/app": minor
---

Added: project webhooks and git links show their last 20 deliveries

Each webhook on the Webhooks tab and each repository link on the Git tab has a collapsed "Recent
deliveries" list: when, the event, delivered or failed, the HTTP status and the redacted error,
with the target shown as its host only. A project admin can see why GitHub shows no status or a
receiver saw nothing without asking a site admin. Read-only; attempts are kept for 30 days.

Schema: none (reads the `delivery_log` table added in the previous release step)
