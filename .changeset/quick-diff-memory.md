---
"@storyshelf/app": patch
"@storyshelf/core": patch
---

Fixed: a changed snapshot is diffed from the images already in memory, and a request reads its session once.

Core passes the captured and the frozen baseline buffers to the diff instead of reading both back from storage (two reads fewer per changed snapshot; the storage read stays as the fallback, and the same-path shortcut is kept). The app resolves the session once per request instead of twice; nothing is cached across requests, an `Authorization` header still means the cookie is ignored, and `readSessionCookie` is still the one reader.

Schema: none
