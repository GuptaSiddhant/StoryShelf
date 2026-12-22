---
"@storyshelf/core": minor
"@storyshelf/auth": minor
"@storyshelf/app": minor
"create-storyshelf": patch
---

Breaking: SHELF_SECRET and SHELF_ADMIN_TOKEN must be at least 32 characters

The server refuses to start with a shorter `SHELF_SECRET` (`config.secret`), with or without
sign-in, or a shorter `SHELF_ADMIN_TOKEN` (`config.adminToken`). Generate a value with
`openssl rand -hex 32`. To replace a short `SHELF_SECRET` without losing stored credentials, put the
old value in `SHELF_SECRET_PREVIOUS`, which has no minimum, and follow the secret rotation guide.
