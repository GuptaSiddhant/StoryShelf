---
"@storyshelf/app": minor
"@storyshelf/core": minor
---

Added: admin Server tab shows the running and latest version, and Overview flags an upgrade

The Server tab lists the running version, the latest published `@storyshelf/app`, how many releases behind, release-note links and the database's recorded schema release. The Overview raises "Upgrade available" when the server is a minor or more behind. The lookup runs at most once a day through `@storyshelf/common/http`, sends no instance id or origin, fails quietly to "unknown", and `updateCheck.enabled` (`SHELF_UPDATE_CHECK=false`) turns it off.

Schema: none
