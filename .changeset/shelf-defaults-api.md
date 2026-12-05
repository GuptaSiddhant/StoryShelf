---
"@storyshelf/app": minor
---

Added: `GET` and `PUT /api/v1/admin/defaults` for shelf-wide project defaults

Shelf admins read and replace the defaults new projects copy (ADR 0055). `POST /api/v1/projects` and the new-project form apply them: an explicit value, then the shelf default, then the database default. Testing-only defaults are stored but copied only when testing is on. A default target the runner cannot capture refuses the create.

Schema: none
