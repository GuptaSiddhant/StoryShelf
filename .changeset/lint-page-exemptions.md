---
"@storyshelf/app": patch
---

Internal: clear the lint exemptions on the build-detail and settings pages

Splits the settings tests, members and tokens pages into section components and removes the legacy oxlint override for these pages and `docker.ts`. No visual change.
