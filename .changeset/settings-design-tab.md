---
"@storyshelf/app": minor
---

Changed: project settings get a Design tab; webhooks and the AI profile move

Design files, component mapping and provider credentials move from Capture & tests to a new admin-only Design tab (left out of the tab bar, and 404 at its URL, for everyone else). Webhooks leave Access for Review & notifications, beside the channels and git links, and keep their delivery log. The AI profile moves from Capture & tests to General, still admin-only. Saves return to the section's new tab, and old links (`/settings/ai`, `/settings/webhooks`, and anchors such as `/settings/capture#ai`) still land on the right section.
